import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { WebSocketServer } from "ws";
import { runQaAgent } from "./agents/qa-agent.js";
import { predictFollowup, suggestQuestions } from "./agents/suggest-agent.js";
import { draftNote, dropCheckpoint } from "./agents/rewrite-agent.js";
import { labelTopics, needsTopics } from "./agents/topic-agent.js";
import { parseSrtOrVtt, probeMedia } from "./asr.js";
import { CONFIG } from "./config.js";
import { broadcast, join } from "./hub.js";
import { finishTalk, isBusy, stopRewrite } from "./jobs.js";
import { readSettings, saveSettings } from "./settings.js";
import { LiveSession, recover } from "./live.js";
import {
  appendQuestion,
  createTalkId,
  deleteTalk,
  ensureTalkDir,
  listTalks,
  readMeta,
  readNote,
  readQuestions,
  readTranscript,
  resolveNoteTimestamps,
  swapPrevious,
  talkDir,
  updateMeta,
  writeMeta,
  writeNote,
  writeTranscript,
} from "./store.js";
import type { LiveQuestion, TalkMeta } from "./types.js";

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(data));
}

/** The server has no login, so only our own page (on localhost or a local network) may call it. */
const OWN_HOST =
  /^(127\.0\.0\.1|localhost|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|[a-zA-Z0-9-]+\.local)(:\d+)?$/;
function sameOrigin(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  return OWN_HOST.test(req.headers.host || "") && (!origin || OWN_HOST.test(origin.replace(/^https?:\/\//, "")));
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
  if (!sameOrigin(req)) return sendJson(res, 403, { error: "Other sites may not use this server" });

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

    if (p === "/api/settings") {
      if (req.method === "GET") return sendJson(res, 200, readSettings());
      if (req.method === "PUT") return sendJson(res, 200, saveSettings(await readJsonBody(req)));
    }

    // List all talks
    if (req.method === "GET" && p === "/api/talks") {
      const thumbAt = (id: string) => {
        try {
          return fs.statSync(path.join(talkDir(id), "thumb.png")).mtimeMs;
        } catch {
          return undefined;
        }
      };
      return sendJson(res, 200, { talks: listTalks().map((t) => ({ ...t, thumbAt: thumbAt(t.id) })) });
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
        title: (body.title || "").trim() || new Date().toLocaleString(),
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
        titleByUser: Boolean(body.title?.trim()),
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

      if (body.srtPath && fs.existsSync(body.srtPath)) {
        writeTranscript(id, parseSrtOrVtt(fs.readFileSync(body.srtPath, "utf8")));
      }
      finishTalk(id, { rewrite: body.autoRewrite });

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

      finishTalk(id);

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
        const draft = meta.status === "ready" ? null : draftNote(talkId, sentences);
        const questions = readQuestions(talkId);
        // Notes from before topics existed get them in the background; the page reloads when they arrive.
        if (meta.status === "ready" && needsTopics(talkId))
          void labelTopics(talkId).then((saved) => saved && broadcast(talkId, { type: "sync" }));
        return sendJson(res, 200, {
          talk: meta,
          sentences,
          liveNote: liveNote ? resolveNoteTimestamps(liveNote, sentences) : null,
          finalNote: finalNote ? resolveNoteTimestamps(finalNote, sentences) : null,
          frozenNote: frozenNote ? resolveNoteTimestamps(frozenNote, sentences) : null,
          draftNote: draft,
          questions,
        });
      }

      if (req.method === "PATCH" && sub === "") {
        const { title } = await readJsonBody<{ title?: string }>(req);
        if (!title?.trim()) return sendJson(res, 400, { error: "Empty title" });
        return sendJson(res, 200, { talk: updateMeta(talkId, { title: title.trim(), titleByUser: true }) });
      }

      // The recording page was closed. Finish at once instead of waiting for it to come back.
      if (req.method === "POST" && sub === "end") {
        LiveSession.find(talkId)?.stop();
        return sendJson(res, 202, { ok: true });
      }

      if (req.method === "DELETE" && sub === "") {
        if (LiveSession.find(talkId) || isBusy(talkId)) return sendJson(res, 409, { error: "Still working on this talk" });
        deleteTalk(talkId);
        return sendJson(res, 200, { ok: true });
      }

      // Range-capable media streaming for instant right-click seek (supports GET and HEAD)
      // A small picture of the note for the talk list, drawn by the page from its overview.
      if (sub === "thumb") {
        const file = path.join(talkDir(talkId), "thumb.png");
        if (req.method === "PUT") {
          const buf = await readBodyBuffer(req);
          if (buf.length > 2_000_000 || buf.subarray(1, 4).toString() !== "PNG") return sendJson(res, 400, { error: "Not a PNG" });
          fs.writeFileSync(file, buf);
          return sendJson(res, 200, { ok: true });
        }
        if (req.method === "GET") {
          if (!fs.existsSync(file)) return sendJson(res, 404, { error: "No picture yet" });
          res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-cache" });
          return res.end(fs.readFileSync(file));
        }
      }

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
                      });
            res.end();
            return;
          }
          res.writeHead(206, {
            "Content-Range": `bytes ${start}-${end}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": end - start + 1,
            "Content-Type": ct,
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
        const body = await readJsonBody<{ model?: string; again?: boolean }>(req).catch(() => ({} as { model?: string; again?: boolean }));
        // "again" throws away an unfinished attempt; a plain retry continues it.
        if (body.again) dropCheckpoint(talkId);
        finishTalk(talkId, { rewrite: true, model: body.model });
        return sendJson(res, 202, { ok: true });
      }

      // Leave the unfinished rewrite and keep the note there was.
      if (req.method === "POST" && sub === "stop") {
        return sendJson(res, stopRewrite(talkId) ? 202 : 409, { ok: true });
      }

      // The finished note and the one it replaced change places.
      if (req.method === "POST" && sub === "previous") {
        if (isBusy(talkId) || !swapPrevious(talkId)) return sendJson(res, 409, { error: "No earlier note" });
        broadcast(talkId, { type: "sync" });
        return sendJson(res, 200, { ok: true });
      }

      // Freeze verified final note for Stage 5 formal testing
      if (req.method === "POST" && sub === "freeze") {
        const finalNote = readNote(talkId, "final");
        if (!finalNote) return sendJson(res, 400, { error: "No final note to freeze" });
        const frozen = { ...finalNote, version: "frozen" as const };
        writeNote(talkId, frozen);
        return sendJson(res, 200, { ok: true, frozenNote: frozen });
      }

      // Three example questions for the empty question panel.
      if (req.method === "GET" && sub === "suggest") {
        return sendJson(res, 200, { questions: await suggestQuestions(talkId) });
      }

      // One very short predicted follow-up question for the composer TAB hint.
      if (req.method === "POST" && sub === "followup") {
        const body = await readJsonBody<{ question?: string; answer?: string }>(req);
        const question = await predictFollowup(talkId, body.question ?? "", body.answer ?? "");
        return sendJson(res, 200, { question });
      }

      // Streaming SSE Q&A (Review mode — ephemeral, not attached to timeline; Live mode saves if saveLive=true)
      if (req.method === "POST" && sub === "qa") {
        const body = await readJsonBody<{
          question: string;
          saveLive?: boolean;
          askedAtMs?: number;
          history?: { question: string; answer: string; blocks?: string[] }[];
          blocks?: string[];
          /** data: URLs of pictures, at most 4. */
          images?: string[];
        }>(req);
        if (!body.question?.trim()) return sendJson(res, 400, { error: "Empty question" });

        const sentences = LiveSession.find(talkId)?.heard() ?? readTranscript(talkId);
        const activeNote =
          readNote(talkId, "frozen") || readNote(talkId, "final") || readNote(talkId, "live");

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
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
          const images = (body.images ?? [])
            .slice(0, 4)
            .map((u) => /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(u))
            .filter((m): m is RegExpExecArray => !!m)
            .map((m) => ({ type: "image" as const, mimeType: m[1], data: m[2] }));
          const blocks = (body.blocks ?? []).slice(0, 12);
          const qaRes = await runQaAgent(talkId, body.question.trim(), sentences, activeNote, {
            history: (body.history ?? []).slice(-4),
            blocks,
            images,
            live: !!LiveSession.find(talkId),
          }, {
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
              ...(blocks.length ? { blocks } : {}),
              ...(images.length ? { images: images.length } : {}),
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

const wss = new WebSocketServer({ server, verifyClient: ({ req }: { req: http.IncomingMessage }) => sameOrigin(req) });

wss.on("connection", (ws, req) => {
  const m = (req.url || "").match(/^\/ws\/(talk|live)\/([a-zA-Z0-9_-]+)$/);
  const meta = m && readMeta(m[2]);
  if (!m || !meta) return ws.close(1008, "Talk not found");
  if (m[1] === "talk") return join(meta.id, ws);
  if (meta.status !== "recording") return ws.send(JSON.stringify({ type: "stopped" }));
  LiveSession.open(meta.id).attach(ws);
});

recover();
server.listen(CONFIG.port, CONFIG.host, () => {
  console.log(`Listening on http://${CONFIG.host}:${CONFIG.port}`);
});
