import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { CONFIG } from "./config.js";
import {
  appendLog,
  appendQuestion,
  appendSentence,
  createTalkId,
  deleteTalk,
  ensureTalkDir,
  listTalks,
  readMeta,
  readNote,
  readQuestions,
  readTranscript,
  resolveNoteTimestamps,
  talkDir,
  updateMeta,
  writeMeta,
  writeNote,
  writeTranscript,
} from "./store.js";
import {
  parseSrtOrVtt,
  probeMedia,
  RealtimeAsrSession,
  remuxMediaSeekable,
  transcribeMediaFile,
} from "./asr.js";
import { runQaAgent } from "./agents/qa-agent.js";
import { LiveNotesController } from "./agents/live-notes-agent.js";
import { runFullRewriteAgent } from "./agents/rewrite-agent.js";
import type { LiveQuestion, TalkMeta } from "./types.js";

// Broadcast channel per talkId so Note Page receives live rewrite progress
const talkSockets = new Map<string, Set<WebSocket>>();
const activeRewrites = new Set<string>();
function broadcast(talkId: string, msg: Record<string, unknown>): void {
  const set = talkSockets.get(talkId);
  if (!set) return;
  const payload = JSON.stringify(msg);
  for (const ws of set) {
    if (ws.readyState === WebSocket.OPEN) ws.send(payload);
  }
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(data));
}

async function readBodyBuffer(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

async function readJsonBody<T = any>(req: http.IncomingMessage): Promise<T> {
  const buf = await readBodyBuffer(req);
  return JSON.parse(buf.toString("utf8")) as T;
}

function contentTypeFor(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  return "application/octet-stream";
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,X-File-Name,X-Talk-Title",
    });
    res.end();
    return;
  }

  const url = new URL(req.url || "/", `http://${CONFIG.host}:${CONFIG.port}`);
  const p = url.pathname;

  try {
    // Health & model configuration check (never exposes keys)
    if (req.method === "GET" && p === "/api/health") {
      return sendJson(res, 200, {
        ok: true,
        host: CONFIG.host,
        port: CONFIG.port,
        keysConfigured: {
          qianwen: Boolean(CONFIG.qianwenApiKey),
          deepseek: Boolean(CONFIG.deepseekApiKey),
        },
        models: CONFIG.models,
      });
    }

    // List all talks
    if (req.method === "GET" && p === "/api/talks") {
      return sendJson(res, 200, { talks: listTalks() });
    }

    // Create a new live recording talk
    if (req.method === "POST" && p === "/api/talks/live") {
      const body = await readJsonBody<{
        title?: string;
        sourceType?: "mic" | "system";
        hasVideo?: boolean;
      }>(req);
      const id = createTalkId();
      ensureTalkDir(id);
      const meta: TalkMeta = {
        id,
        title: (body.title || "").trim() || `Live Talk ${new Date().toLocaleString()}`,
        createdAt: new Date().toISOString(),
        durationMs: 0,
        language: "auto",
        sourceType: body.sourceType === "system" ? "system" : "mic",
        mediaFile: "media.webm",
        hasVideo: body.hasVideo !== false,
        status: "recording",
        hasLiveNote: false,
        hasFinalNote: false,
        hasFrozenNote: false,
      };
      writeMeta(meta);
      writeTranscript(id, []);
      return sendJson(res, 201, { talk: meta });
    }

    // Import local file by server path (convenient for local E01/E02/E03 talks)
    if (req.method === "POST" && p === "/api/talks/import-local") {
      const body = await readJsonBody<{
        title?: string;
        speaker?: string;
        mediaPath: string;
        srtPath?: string;
        autoRewrite?: boolean;
      }>(req);
      if (!body.mediaPath || !fs.existsSync(body.mediaPath)) {
        return sendJson(res, 400, { error: `Media file not found: ${body.mediaPath}` });
      }
      const id = createTalkId();
      const dir = ensureTalkDir(id);
      const ext = path.extname(body.mediaPath) || ".mp4";
      const mediaFile = `media${ext}`;
      const destMedia = path.join(dir, mediaFile);
      fs.copyFileSync(body.mediaPath, destMedia);

      const probed = await probeMedia(destMedia);
      const meta: TalkMeta = {
        id,
        title:
          (body.title || "").trim() ||
          path.basename(body.mediaPath, ext).replace(/^YT_[^_]+_/, ""),
        speaker: body.speaker,
        createdAt: new Date().toISOString(),
        durationMs: probed.durationMs,
        language: "en",
        sourceType: "import",
        mediaFile,
        hasVideo: probed.hasVideo,
        status: body.srtPath ? "generating" : "transcribing",
        hasLiveNote: false,
        hasFinalNote: false,
        hasFrozenNote: false,
      };
      writeMeta(meta);

      // Run import pipeline asynchronously so UI immediately navigates & streams status
      (async () => {
        try {
          let sentences;
          if (body.srtPath && fs.existsSync(body.srtPath)) {
            sentences = parseSrtOrVtt(fs.readFileSync(body.srtPath, "utf8"));
            writeTranscript(id, sentences);
            broadcast(id, { type: "status", status: "transcribed", sentencesCount: sentences.length });
          } else {
            sentences = await transcribeMediaFile(destMedia, dir, (stage) => {
              broadcast(id, { type: "progress", stage, pct: 8 });
            });
            writeTranscript(id, sentences);
          }
          if (body.autoRewrite !== false) {
            activeRewrites.add(id);
            try {
              const finalNote = await runFullRewriteAgent(id, sentences, null, undefined, {
                onProgress: (stage, pct) => broadcast(id, { type: "progress", stage, pct }),
              });
              broadcast(id, { type: "rewrite_done", note: finalNote });
            } finally {
              activeRewrites.delete(id);
            }
          } else {
            updateMeta(id, { status: "ready" });
            broadcast(id, { type: "status", status: "ready" });
          }
        } catch (err: any) {
          updateMeta(id, { status: "error", errorMessage: err?.message || String(err) });
          broadcast(id, { type: "error", error: err?.message || String(err) });
        }
      })();

      return sendJson(res, 201, { talk: meta });
    }

    // Import uploaded binary file from browser (<input type="file">)
    if (req.method === "POST" && p === "/api/talks/import-upload") {
      const fileName = decodeURIComponent(String(req.headers["x-file-name"] || "talk.mp4"));
      const title = decodeURIComponent(
        String(req.headers["x-talk-title"] || path.basename(fileName, path.extname(fileName)))
      );
      const buf = await readBodyBuffer(req);
      if (buf.length === 0) return sendJson(res, 400, { error: "Empty upload" });

      const id = createTalkId();
      const dir = ensureTalkDir(id);
      const ext = path.extname(fileName) || ".mp4";
      const mediaFile = `media${ext}`;
      const destMedia = path.join(dir, mediaFile);
      fs.writeFileSync(destMedia, buf);

      const probed = await probeMedia(destMedia);
      const meta: TalkMeta = {
        id,
        title,
        createdAt: new Date().toISOString(),
        durationMs: probed.durationMs,
        language: "auto",
        sourceType: "import",
        mediaFile,
        hasVideo: probed.hasVideo,
        status: "transcribing",
        hasLiveNote: false,
        hasFinalNote: false,
        hasFrozenNote: false,
      };
      writeMeta(meta);

      (async () => {
        try {
          const sentences = await transcribeMediaFile(destMedia, dir, (stage) => {
            broadcast(id, { type: "progress", stage, pct: 8 });
          });
          writeTranscript(id, sentences);
          activeRewrites.add(id);
          try {
            const finalNote = await runFullRewriteAgent(id, sentences, null, undefined, {
              onProgress: (stage, pct) => broadcast(id, { type: "progress", stage, pct }),
            });
            broadcast(id, { type: "rewrite_done", note: finalNote });
          } finally {
            activeRewrites.delete(id);
          }
        } catch (err: any) {
          updateMeta(id, { status: "error", errorMessage: err?.message || String(err) });
          broadcast(id, { type: "error", error: err?.message || String(err) });
        }
      })();

      return sendJson(res, 201, { talk: meta });
    }

    // Talk-specific routes: /api/talks/:id/...
    const mTalk = p.match(/^\/api\/talks\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/);
    if (mTalk) {
      const talkId = mTalk[1];
      const sub = mTalk[2] || "";
      const meta = readMeta(talkId);
      if (!meta) return sendJson(res, 404, { error: "Talk not found" });

      if (req.method === "GET" && sub === "") {
        const sentences = readTranscript(talkId);
        const liveNote = readNote(talkId, "live");
        const finalNote = readNote(talkId, "final");
        const frozenNote = readNote(talkId, "frozen");
        const questions = readQuestions(talkId);
        return sendJson(res, 200, {
          talk: meta,
          sentences,
          liveNote: liveNote ? resolveNoteTimestamps(liveNote, sentences) : null,
          finalNote: finalNote ? resolveNoteTimestamps(finalNote, sentences) : null,
          frozenNote: frozenNote ? resolveNoteTimestamps(frozenNote, sentences) : null,
          questions,
        });
      }

      if (req.method === "DELETE" && sub === "") {
        deleteTalk(talkId);
        return sendJson(res, 200, { ok: true });
      }

      // Range-capable media streaming for instant right-click seek (supports GET and HEAD)
      if ((req.method === "GET" || req.method === "HEAD") && sub === "media") {
        const mediaPath = path.join(talkDir(talkId), meta.mediaFile);
        if (!fs.existsSync(mediaPath)) return sendJson(res, 404, { error: "Media missing" });
        const stat = fs.statSync(mediaPath);
        const ct = contentTypeFor(meta.mediaFile);
        const range = req.headers.range;
        if (range) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
          if (!match) {
            res.writeHead(416, {
              "Content-Range": `bytes */${stat.size}`,
              "Access-Control-Allow-Origin": "*",
            });
            res.end();
            return;
          }
          let start: number;
          let end: number;
          if (match[1] === "" && match[2] !== "") {
            // Suffix byte range: bytes=-N
            const suffix = parseInt(match[2], 10);
            start = Math.max(0, stat.size - suffix);
            end = stat.size - 1;
          } else {
            start = parseInt(match[1], 10);
            end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
          }
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= stat.size || start > end) {
            res.writeHead(416, {
              "Content-Range": `bytes */${stat.size}`,
              "Access-Control-Allow-Origin": "*",
            });
            res.end();
            return;
          }
          res.writeHead(206, {
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": end - start + 1,
            "Content-Type": ct,
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          const stream = fs.createReadStream(mediaPath, { start, end });
          res.on("close", () => stream.destroy());
          stream.on("error", () => {
            if (!res.writableEnded) res.end();
          });
          stream.pipe(res);
        } else {
          res.writeHead(200, {
            "Content-Length": stat.size,
            "Accept-Ranges": "bytes",
            "Content-Type": ct,
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Expose-Headers": "Content-Range, Accept-Ranges, Content-Length",
          });
          if (req.method === "HEAD") {
            res.end();
            return;
          }
          const stream = fs.createReadStream(mediaPath);
          res.on("close", () => stream.destroy());
          stream.on("error", () => {
            if (!res.writableEnded) res.end();
          });
          stream.pipe(res);
        }
        return;
      }

      // Trigger or resume full-talk Pi Agent rewrite
      if (req.method === "POST" && sub === "rewrite") {
        const body = await readJsonBody<{ model?: string }>(req).catch(() => ({} as { model?: string }));
        const sentences = readTranscript(talkId);
        if (sentences.length === 0) {
          return sendJson(res, 400, { error: "No transcript sentences yet" });
        }
        if (activeRewrites.has(talkId)) {
          return sendJson(res, 202, { ok: true, status: "generating", alreadyRunning: true });
        }
        const liveNote = readNote(talkId, "live");
        updateMeta(talkId, { status: "generating", errorMessage: undefined });
        activeRewrites.add(talkId);
        (async () => {
          try {
            const finalNote = await runFullRewriteAgent(
              talkId,
              sentences,
              liveNote,
              body.model,
              { onProgress: (stage, pct) => broadcast(talkId, { type: "progress", stage, pct }) }
            );
            broadcast(talkId, { type: "rewrite_done", note: finalNote });
          } catch (err: any) {
            updateMeta(talkId, { status: "error", errorMessage: err?.message || String(err) });
            broadcast(talkId, { type: "error", error: err?.message || String(err) });
          } finally {
            activeRewrites.delete(talkId);
          }
        })();
        return sendJson(res, 202, { ok: true, status: "generating" });
      }

      // Freeze verified final note for Stage 5 formal testing
      if (req.method === "POST" && sub === "freeze") {
        const finalNote = readNote(talkId, "final");
        if (!finalNote) return sendJson(res, 400, { error: "No final note to freeze" });
        const frozen = { ...finalNote, version: "frozen" as const };
        writeNote(talkId, frozen);
        return sendJson(res, 200, { ok: true, frozenNote: frozen });
      }

      // Streaming SSE Q&A (Review mode — ephemeral, not attached to timeline; Live mode saves if saveLive=true)
      if (req.method === "POST" && sub === "qa") {
        const body = await readJsonBody<{
          question: string;
          saveLive?: boolean;
          askedAtMs?: number;
        }>(req);
        if (!body.question?.trim()) return sendJson(res, 400, { error: "Empty question" });

        const sentences = readTranscript(talkId);
        const activeNote =
          readNote(talkId, "frozen") || readNote(talkId, "final") || readNote(talkId, "live");

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
          "Access-Control-Allow-Origin": "*",
        });
        res.flushHeaders?.();
        let closed = false;
        req.on("close", () => {
          closed = true;
        });
        const sendEv = (event: string, data: unknown) => {
          if (closed || res.writableEnded) return;
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        try {
          const qaRes = await runQaAgent(talkId, body.question.trim(), sentences, activeNote, {
            onThinkingDelta: (delta) => sendEv("thinking", { delta }),
            onTextDelta: (delta) => sendEv("delta", { delta }),
          });
          let savedQuestion: LiveQuestion | null = null;
          if (body.saveLive) {
            savedQuestion = {
              id: `q-${Date.now()}`,
              askedAtMs:
                body.askedAtMs ??
                (sentences.length ? sentences[sentences.length - 1].endMs : 0),
              createdAt: new Date().toISOString(),
              question: body.question.trim(),
              answer: qaRes.answer,
              thinkingSummary: qaRes.thinkingSummary,
              citations: qaRes.citations,
              model: qaRes.model,
            };
            appendQuestion(talkId, savedQuestion);
            broadcast(talkId, { type: "question_saved", question: savedQuestion });
          }
          sendEv("done", { ...qaRes, savedQuestion });
        } catch (err: any) {
          sendEv("error", { error: err?.message || String(err) });
        } finally {
          res.end();
        }
        return;
      }
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err: any) {
    console.error("[Server error]", err);
    if (!res.headersSent) {
      const status = err instanceof SyntaxError ? 400 : 500;
      sendJson(res, status, { error: err?.message || String(err) });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

// WebSocket server for both live recording (/ws/live/:talkId) and note progress (/ws/talk/:talkId)
const wss = new WebSocketServer({ server });

wss.on("connection", (ws, req) => {
  const url = new URL(req.url || "/", `http://${CONFIG.host}:${CONFIG.port}`);

  // Watch-only progress socket for Note Page
  const mWatch = url.pathname.match(/^\/ws\/talk\/([a-zA-Z0-9_-]+)$/);
  if (mWatch) {
    const talkId = mWatch[1];
    if (!talkSockets.has(talkId)) talkSockets.set(talkId, new Set());
    talkSockets.get(talkId)!.add(ws);
    ws.on("close", () => talkSockets.get(talkId)?.delete(ws));
    return;
  }

  // Live recording + ASR + live-growing notes socket
  const mLive = url.pathname.match(/^\/ws\/live\/([a-zA-Z0-9_-]+)$/);
  if (!mLive) {
    ws.close(1008, "Unknown WebSocket path");
    return;
  }

  const talkId = mLive[1];
  const meta = readMeta(talkId);
  if (!meta) {
    ws.close(1008, "Talk not found");
    return;
  }

  if (!talkSockets.has(talkId)) talkSockets.set(talkId, new Set());
  talkSockets.get(talkId)!.add(ws);

  const dir = ensureTalkDir(talkId);
  const rawMediaPath = path.join(dir, "_raw.webm");
  const finalMediaPath = path.join(dir, meta.mediaFile || "media.webm");
  const mediaStream = fs.createWriteStream(rawMediaPath, { flags: "a" });
  let stopping = false;
  let stoppedCleanly = false;

  const sentences = readTranscript(talkId);
  const liveCtrl = new LiveNotesController(talkId, readNote(talkId, "live"), {
    onBlockAdded: (note, block) => {
      broadcast(talkId, { type: "note_block_added", note, block });
    },
    onBlockReplaced: (note, block, reason) => {
      broadcast(talkId, { type: "note_block_replaced", note, block, reason });
    },
    onStatus: (status, detail) => {
      broadcast(talkId, { type: "notes_status", status, detail });
    },
  });

  const asr = new RealtimeAsrSession(
    {
      onInterim: (text, beginMs) => {
        broadcast(talkId, { type: "asr_interim", text, beginMs });
      },
      onFinal: (sentence) => {
        sentences.push(sentence);
        appendSentence(talkId, sentence);
        broadcast(talkId, { type: "asr_final", sentence });
        if (liveCtrl.shouldTrigger(sentences)) {
          liveCtrl.runRound(sentences).catch(() => {});
        }
      },
      onStatus: (status, detail) => {
        broadcast(talkId, { type: "asr_status", status, detail });
      },
    },
    sentences.length
  );
  asr.start();

  // Binary framing protocol: 1st byte = 0x01 for 16kHz PCM audio, 0x02 for WebM media chunk
  ws.on("message", async (data, isBinary) => {
    if (isBinary) {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (buf.length < 2) return;
      const tag = buf[0];
      const payload = buf.subarray(1);
      if (tag === 0x01) {
        if (!stopping) asr.sendPcmChunk(payload);
      } else if (tag === 0x02) {
        if (!stopping && !mediaStream.writableEnded) mediaStream.write(payload);
      }
      return;
    }

    try {
      const msg = JSON.parse(data.toString("utf8"));
      if (msg.type === "trigger_live_note") {
        liveCtrl.runRound(sentences, true).catch(() => {});
      } else if (msg.type === "stop") {
        if (stopping) return;
        stopping = true;
        await asr.stop();
        if (!mediaStream.writableEnded) {
          await new Promise<void>((resolve) => mediaStream.end(() => resolve()));
        }
        // Remux WebM with ffmpeg so browser seeking works reliably
        if (fs.existsSync(rawMediaPath) && fs.statSync(rawMediaPath).size > 0) {
          try {
            await remuxMediaSeekable(rawMediaPath, finalMediaPath);
            fs.unlinkSync(rawMediaPath);
          } catch {
            fs.renameSync(rawMediaPath, finalMediaPath);
          }
        }
        const probed = fs.existsSync(finalMediaPath)
          ? await probeMedia(finalMediaPath)
          : { durationMs: sentences.length ? sentences[sentences.length - 1].endMs : 0, hasVideo: false };
        const durationMs =
          probed.durationMs || (sentences.length ? sentences[sentences.length - 1].endMs : 0);

        // Flush any remaining live transcript into live note before starting full rewrite
        if (sentences.length > 0 && liveCtrl.getNote().blocks.length === 0) {
          await liveCtrl.runRound(sentences, true);
        }

        const shouldRewrite = sentences.length > 0 && msg.autoRewrite !== false;
        updateMeta(talkId, {
          durationMs,
          hasVideo: probed.hasVideo,
          status: shouldRewrite ? "generating" : "ready",
        });
        stoppedCleanly = true;
        broadcast(talkId, { type: "recording_stopped", talkId, durationMs });

        // Kick off post-talk full rewrite in background (keeping live note intact!)
        if (shouldRewrite && !activeRewrites.has(talkId)) {
          activeRewrites.add(talkId);
          runFullRewriteAgent(talkId, sentences, liveCtrl.getNote(), undefined, {
            onProgress: (stage, pct) => broadcast(talkId, { type: "progress", stage, pct }),
          })
            .then((finalNote) => broadcast(talkId, { type: "rewrite_done", note: finalNote }))
            .catch((err: any) => {
              updateMeta(talkId, { status: "error", errorMessage: err?.message || String(err) });
              broadcast(talkId, { type: "error", error: err?.message || String(err) });
            })
            .finally(() => activeRewrites.delete(talkId));
        }
      }
    } catch (err: any) {
      appendLog(talkId, { kind: "system", detail: { wsError: err?.message || String(err) } });
    }
  });

  ws.on("close", () => {
    talkSockets.get(talkId)?.delete(ws);
    if (!stopping) {
      stopping = true;
      asr.stop().catch(() => {});
      const finalizeMedia = async () => {
        try {
          if (!mediaStream.writableEnded) {
            await new Promise<void>((resolve) => mediaStream.end(() => resolve()));
          }
          if (!stoppedCleanly && fs.existsSync(rawMediaPath) && fs.statSync(rawMediaPath).size > 0) {
            try {
              await remuxMediaSeekable(rawMediaPath, finalMediaPath);
              fs.unlinkSync(rawMediaPath);
            } catch {
              fs.renameSync(rawMediaPath, finalMediaPath);
            }
          }
          const cur = readMeta(talkId);
          if (cur && cur.status === "recording") {
            const durationMs = sentences.length ? sentences[sentences.length - 1].endMs : 0;
            updateMeta(talkId, { durationMs, status: "ready" });
          }
        } catch {}
      };
      finalizeMedia().catch(() => {});
    }
  });
});

server.listen(CONFIG.port, CONFIG.host, () => {
  console.log(`[Group17 Server] Listening strictly on http://${CONFIG.host}:${CONFIG.port}`);
  console.log(`[Group17 Server] Models:`, JSON.stringify(CONFIG.models));
});
