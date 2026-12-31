import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { runQaAgent } from "./agents/qa-agent.js";
import { predictFollowup, suggestQuestions } from "./agents/suggest-agent.js";
import { draftNote, dropCheckpoint } from "./agents/rewrite-agent.js";
import { labelTopics, needsTopics } from "./agents/topic-agent.js";
import { parseSrtOrVtt, probeMedia } from "./asr.js";
import { cloudAuth, PROVIDER_CATALOG, sameOriginAllowed, SessionManager } from "./cloud.js";
import {
  ApiKeyRequiredError,
  CONFIG,
  hasAiCredentials,
  runWithContext,
  WEB_DIST_DIR,
} from "./config.js";
import { broadcast, join } from "./hub.js";
import { activeJobCount, activeJobWorkspaces, finishTalk, isBusy, stopRewrite } from "./jobs.js";
import { readSettings, saveSettings } from "./settings.js";
import { LiveSession, recover } from "./live.js";
import {
  appendQuestion,
  createTalkId,
  deleteTalk,
  ensureTalkDir,
  isSampleTalk,
  listTalks,
  pruneExpiredWorkspaces,
  readMeta,
  readNote,
  readQuestions,
  readTranscript,
  resolveNoteTimestamps,
  SampleReadOnlyError,
  swapPrevious,
  talkDir,
  updateMeta,
  writeMeta,
  writeNote,
  writeTranscript,
} from "./store.js";
import type { LiveQuestion, TalkMeta } from "./types.js";

class PayloadTooLargeError extends Error {
  readonly status = 413;
  readonly code = "PAYLOAD_TOO_LARGE";
  constructor(maxMb: number) {
    super(`Upload exceeds the ${maxMb} MB limit`);
    this.name = "PayloadTooLargeError";
  }
}

function sendJson(res: http.ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(data));
}

async function readBodyBuffer(req: http.IncomingMessage, maxBytes = Infinity): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const c of req) {
    const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
    total += buf.length;
    if (total > maxBytes) {
      throw new PayloadTooLargeError(Math.round(maxBytes / (1024 * 1024)));
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody<T = any>(req: http.IncomingMessage, maxBytes = 16 * 1024 * 1024): Promise<T> {
  const buf = await readBodyBuffer(req, maxBytes);
  return JSON.parse(buf.toString("utf8")) as T;
}

function contentTypeFor(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".mp4") return "video/mp4";
  if (ext === ".webm") return "video/webm";
  if (ext === ".m4a") return "audio/mp4";
  if (ext === ".mp3") return "audio/mpeg";
  if (ext === ".wav") return "audio/wav";
  if (ext === ".ogg") return "audio/ogg";
  if (ext === ".html") return "text/html; charset=utf-8";
  if (ext === ".js" || ext === ".mjs") return "application/javascript; charset=utf-8";
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".json") return "application/json; charset=utf-8";
  if (ext === ".svg") return "image/svg+xml";
  if (ext === ".png") return "image/png";
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".ico") return "image/x-icon";
  if (ext === ".woff2") return "font/woff2";
  if (ext === ".woff") return "font/woff";
  return "application/octet-stream";
}

function tryServeStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  if (pathname.startsWith("/api/") || pathname === "/api" || pathname.startsWith("/ws/")) return false;
  const indexHtml = path.join(WEB_DIST_DIR, "index.html");
  if (!fs.existsSync(indexHtml)) return false;

  const rel = decodeURIComponent(pathname).replace(/^\/+/, "");
  const candidate = rel ? path.resolve(WEB_DIST_DIR, rel) : indexHtml;
  const insideDist = candidate === WEB_DIST_DIR || candidate.startsWith(WEB_DIST_DIR + path.sep);
  let target: string | null = null;
  if (insideDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    target = candidate;
  } else if (!path.extname(rel)) {
    target = indexHtml;
  }
  if (!target) return false;

  const stat = fs.statSync(target);
  const ct = contentTypeFor(target);
  const isAsset = target.startsWith(path.join(WEB_DIST_DIR, "assets") + path.sep);
  res.writeHead(200, {
    "Content-Type": ct,
    "Content-Length": stat.size,
    "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(target);
  res.on("close", () => stream.destroy());
  stream.on("error", () => {
    if (!res.writableEnded) res.end();
  });
  stream.pipe(res);
  return true;
}

export function createAppServer(auth: SessionManager = cloudAuth): {
  server: http.Server;
  wss: WebSocketServer;
} {
  const originOpts = {
    cloudMode: auth.cloudMode,
    publicOrigins: CONFIG.publicOrigins,
    trustProxy: CONFIG.trustProxy,
  };

  const server = http.createServer(async (req, res) => {
    if (!sameOriginAllowed(req, originOpts)) {
      return sendJson(res, 403, { error: "Other sites may not use this server", code: "FORBIDDEN_ORIGIN" });
    }

    const url = new URL(req.url || "/", `http://${CONFIG.host}:${CONFIG.port}`);
    const p = url.pathname;

    if (tryServeStatic(req, res, p)) return;

    const { sid, ctx } = auth.resolveHttp(req, res);

    await runWithContext(ctx, async () => {
      try {
        const requireAi = (): boolean => {
          if (hasAiCredentials()) return true;
          sendJson(res, 401, {
            error: "API key required. Configure your own key or unlock with password.",
            code: "KEY_REQUIRED",
          });
          return false;
        };

        const requireWritable = (talkId: string): boolean => {
          if (!isSampleTalk(talkId)) return true;
          sendJson(res, 403, {
            error: "Preloaded sample talks are read-only",
            code: "SAMPLE_READONLY",
          });
          return false;
        };

        // Health & model configuration check (never exposes keys)
        if (req.method === "GET" && p === "/api/health") {
          const authStatus = auth.getStatus(sid);
          return sendJson(res, 200, {
            ok: true,
            host: CONFIG.host,
            port: CONFIG.port,
            cloudMode: auth.cloudMode,
            keysConfigured: {
              qianwen: authStatus.hasAsrKey,
              deepseek: authStatus.hasDeepseekKey,
            },
            models: CONFIG.models,
            auth: authStatus,
          });
        }

        // Auth & provider configuration routes (cloud mode & inspection)
        if (req.method === "GET" && p === "/api/auth/status") {
          return sendJson(res, 200, {
            ...auth.getStatus(sid),
            providers: PROVIDER_CATALOG,
          });
        }

        if (req.method === "PUT" && p === "/api/auth/keys") {
          if (!auth.cloudMode || !sid) {
            return sendJson(res, 400, {
              error: "Custom browser keys are only used in cloud mode",
              code: "LOCAL_MODE",
            });
          }
          const body = await readJsonBody<{
            asrProvider?: string;
            asrApiKey?: string;
            deepseekApiKey?: string;
            deepseekProvider?: string;
          }>(req, 64 * 1024);
          const result = auth.setCustomKeys(sid, body);
          if (!result.ok) {
            return sendJson(res, result.httpStatus, { error: result.error, code: result.code });
          }
          return sendJson(res, 200, result.status);
        }

        if (
          (req.method === "DELETE" && p === "/api/auth/keys") ||
          (req.method === "POST" && p === "/api/auth/logout")
        ) {
          return sendJson(res, 200, auth.clearSession(sid));
        }

        if (req.method === "POST" && p === "/api/auth/unlock") {
          if (!auth.cloudMode || !sid) {
            return sendJson(res, 200, auth.getStatus(sid));
          }
          const body = await readJsonBody<{
            password?: string;
            turnstileToken?: string;
          }>(req, 32 * 1024);
          const result = await auth.unlockWithPassword(sid, auth.clientIp(req), body);
          if (!result.ok) {
            if (result.retryAfterSec) res.setHeader("Retry-After", String(result.retryAfterSec));
            return sendJson(res, result.httpStatus, {
              error: result.error,
              code: result.code,
              ...(result.retryAfterSec ? { retryAfterSec: result.retryAfterSec } : {}),
            });
          }
          return sendJson(res, 200, result.status);
        }

        if (p === "/api/settings") {
          if (req.method === "GET") return sendJson(res, 200, readSettings());
          if (req.method === "PUT") return sendJson(res, 200, saveSettings(await readJsonBody(req)));
        }

        // List all talks (visitor's own talks + preloaded read-only samples in cloud mode)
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
          if (!requireAi()) return;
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

        // Import local file by server path (local mode only; disabled in cloud mode for security)
        if (req.method === "POST" && p === "/api/talks/import-local") {
          if (auth.cloudMode) {
            return sendJson(res, 403, {
              error: "Importing by local server path is disabled in cloud mode",
              code: "LOCAL_ONLY",
            });
          }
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
          void finishTalk(id, { rewrite: body.autoRewrite });

          return sendJson(res, 201, { talk: meta });
        }

        // Import uploaded binary file from browser (<input type="file">)
        if (req.method === "POST" && p === "/api/talks/import-upload") {
          if (!requireAi()) return;
          if (auth.cloudMode && activeJobCount() >= CONFIG.maxConcurrentJobs) {
            return sendJson(res, 429, {
              error: "Server is busy processing other talks. Please try again shortly.",
              code: "SERVER_BUSY",
            });
          }
          const fileName = decodeURIComponent(String(req.headers["x-file-name"] || "talk.mp4"));
          const title = decodeURIComponent(
            String(req.headers["x-talk-title"] || path.basename(fileName, path.extname(fileName)))
          );
          const maxBytes = auth.cloudMode ? CONFIG.maxUploadMb * 1024 * 1024 : Infinity;
          const buf = await readBodyBuffer(req, maxBytes);
          if (buf.length === 0) return sendJson(res, 400, { error: "Empty upload" });

          const id = createTalkId();
          const dir = ensureTalkDir(id);
          const rawExt = path.extname(fileName).toLowerCase();
          const ext = /^\.[a-z0-9]{2,5}$/.test(rawExt) ? rawExt : ".mp4";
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

          void finishTalk(id);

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
            // Notes from before topics existed get them in the background; skip for read-only samples or missing keys.
            if (meta.status === "ready" && !isSampleTalk(talkId) && hasAiCredentials() && needsTopics(talkId)) {
              const bgCtx = ctx;
              void runWithContext(bgCtx, () =>
                labelTopics(talkId).then((saved) => saved && broadcast(talkId, { type: "sync" }))
              );
            }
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
            if (!requireWritable(talkId)) return;
            const { title } = await readJsonBody<{ title?: string }>(req);
            if (!title?.trim()) return sendJson(res, 400, { error: "Empty title" });
            return sendJson(res, 200, { talk: updateMeta(talkId, { title: title.trim(), titleByUser: true }) });
          }

          // The recording page was closed. Finish at once instead of waiting for it to come back.
          if (req.method === "POST" && sub === "end") {
            if (!requireWritable(talkId)) return;
            void LiveSession.find(talkId)?.stop();
            return sendJson(res, 202, { ok: true });
          }

          if (req.method === "DELETE" && sub === "") {
            if (!requireWritable(talkId)) return;
            if (LiveSession.find(talkId) || isBusy(talkId)) return sendJson(res, 409, { error: "Still working on this talk" });
            deleteTalk(talkId);
            return sendJson(res, 200, { ok: true });
          }

          // A small picture of the note for the talk list, drawn by the page from its overview.
          if (sub === "thumb") {
            const file = path.join(talkDir(talkId), "thumb.png");
            if (req.method === "PUT") {
              if (!requireWritable(talkId)) return;
              const buf = await readBodyBuffer(req, 2_000_000);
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
            if (!requireWritable(talkId)) return;
            if (!requireAi()) return;
            if (auth.cloudMode && activeJobCount() >= CONFIG.maxConcurrentJobs) {
              return sendJson(res, 429, {
                error: "Server is busy processing other talks. Please try again shortly.",
                code: "SERVER_BUSY",
              });
            }
            const body = await readJsonBody<{ model?: string; again?: boolean }>(req).catch(
              () => ({} as { model?: string; again?: boolean })
            );
            // "again" throws away an unfinished attempt; a plain retry continues it.
            if (body.again) dropCheckpoint(talkId);
            void finishTalk(talkId, { rewrite: true, model: body.model });
            return sendJson(res, 202, { ok: true });
          }

          // Leave the unfinished rewrite and keep the note there was.
          if (req.method === "POST" && sub === "stop") {
            if (!requireWritable(talkId)) return;
            return sendJson(res, stopRewrite(talkId) ? 202 : 409, { ok: true });
          }

          // The finished note and the one it replaced change places.
          if (req.method === "POST" && sub === "previous") {
            if (!requireWritable(talkId)) return;
            if (isBusy(talkId) || !swapPrevious(talkId)) return sendJson(res, 409, { error: "No earlier note" });
            broadcast(talkId, { type: "sync" });
            return sendJson(res, 200, { ok: true });
          }

          // Freeze verified final note for Stage 5 formal testing
          if (req.method === "POST" && sub === "freeze") {
            if (!requireWritable(talkId)) return;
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
            if (!hasAiCredentials()) return sendJson(res, 200, { question: "" });
            const body = await readJsonBody<{ question?: string; answer?: string }>(req);
            const question = await predictFollowup(talkId, body.question ?? "", body.answer ?? "");
            return sendJson(res, 200, { question });
          }

          // Streaming SSE Q&A (Review mode — ephemeral; Live mode saves if saveLive=true and talk is writable)
          if (req.method === "POST" && sub === "qa") {
            if (!requireAi()) return;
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
              const qaRes = await runQaAgent(
                talkId,
                body.question.trim(),
                sentences,
                activeNote,
                {
                  history: (body.history ?? []).slice(-4),
                  blocks,
                  images,
                  live: !!LiveSession.find(talkId),
                },
                {
                  onThinkingDelta: (delta) => sendEv("thinking", { delta }),
                  onTextDelta: (delta) => sendEv("delta", { delta }),
                }
              );
              let savedQuestion: LiveQuestion | null = null;
              if (body.saveLive && !isSampleTalk(talkId)) {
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
              sendEv("error", {
                error: err?.message || String(err),
                ...(err?.code ? { code: err.code } : {}),
              });
            } finally {
              res.end();
            }
            return;
          }
        }

        sendJson(res, 404, { error: "Not found" });
      } catch (err: any) {
        if (err instanceof ApiKeyRequiredError || err instanceof SampleReadOnlyError || err instanceof PayloadTooLargeError) {
          if (!res.headersSent) return sendJson(res, err.status, { error: err.message, code: err.code });
          return;
        }
        console.error("[Server error]", err);
        if (!res.headersSent) {
          const status = err instanceof SyntaxError ? 400 : 500;
          sendJson(res, status, { error: err?.message || String(err) });
        } else if (!res.writableEnded) {
          res.end();
        }
      }
    });
  });

  const wss = new WebSocketServer({
    server,
    verifyClient: ({ req }: { req: http.IncomingMessage }) => sameOriginAllowed(req, originOpts),
  });

  wss.on("connection", (ws, req) => {
    const { ctx } = auth.resolveWs(req);
    runWithContext(ctx, () => {
      const m = (req.url || "").match(/^\/ws\/(talk|live)\/([a-zA-Z0-9_-]+)$/);
      const meta = m && readMeta(m[2]);
      if (!m || !meta) return ws.close(1008, "Talk not found");
      if (m[1] === "talk") return join(meta.id, ws);
      if (isSampleTalk(meta.id)) return ws.close(4403, "Sample talks are read-only");
      if (!hasAiCredentials()) return ws.close(4401, "API key required");
      if (meta.status !== "recording") return ws.send(JSON.stringify({ type: "stopped" }));
      LiveSession.open(meta.id).attach(ws);
    });
  });

  return { server, wss };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  recover();
  if (CONFIG.cloudMode) {
    setInterval(() => {
      cloudAuth.sweepExpired();
      const activeWs = new Set([...LiveSession.activeWorkspaces(), ...activeJobWorkspaces()]);
      pruneExpiredWorkspaces(CONFIG.workspaceTtlHours, activeWs);
    }, 60 * 60 * 1000).unref();
  }
  const { server } = createAppServer(cloudAuth);
  server.listen(CONFIG.port, CONFIG.host, () => {
    console.log(
      `Listening on http://${CONFIG.host}:${CONFIG.port} (${CONFIG.cloudMode ? "cloud" : "local"} mode)`
    );
  });
}
