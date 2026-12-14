import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import WebSocket from "ws";
import { CONFIG } from "./config.js";
import type { TranscriptSentence } from "./types.js";

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`));
    });
  });
}

export function probeMedia(filePath: string): Promise<{
  durationMs: number;
  hasVideo: boolean;
}> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type",
      "-of",
      "json",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (d) => (out += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) {
        try {
          const parsed = JSON.parse(out);
          const dur = Math.round(Number(parsed.format?.duration || 0) * 1000);
          const hasVideo = (parsed.streams || []).some(
            (s: { codec_type?: string }) => s.codec_type === "video"
          );
          resolve({ durationMs: Number.isFinite(dur) ? dur : 0, hasVideo });
          return;
        } catch {}
      }
      resolve({ durationMs: 0, hasVideo: false });
    });
  });
}

export async function remuxMediaSeekable(
  rawPath: string,
  outPath: string
): Promise<void> {
  await runFfmpeg(["-y", "-i", rawPath, "-c", "copy", outPath]);
}

export function parseSrtOrVtt(rawText: string): TranscriptSentence[] {
  const clean = rawText
    .replace(/^\uFEFF/, "")
    .replace(/^WEBVTT[^\n]*\n+/i, "");
  const blocks = clean.split(/\r?\n\r?\n+/);
  const out: TranscriptSentence[] = [];
  let id = 1;
  const parseTs = (s: string) => {
    const parts = s.trim().replace(",", ".").split(":");
    if (parts.length === 3) {
      return Math.round(
        (Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])) * 1000
      );
    }
    if (parts.length === 2) {
      return Math.round((Number(parts[0]) * 60 + Number(parts[1])) * 1000);
    }
    return 0;
  };
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti === -1) continue;
    const [a, c] = lines[ti].split("-->");
    if (!a || !c) continue;
    const text = lines
      .slice(ti + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    out.push({
      id: id++,
      startMs: parseTs(a),
      endMs: parseTs(c.trim().split(/\s+/)[0]),
      text,
    });
  }
  return out;
}

export async function transcribeMediaFile(
  mediaPath: string,
  workDir: string,
  onProgress?: (stage: string) => void
): Promise<TranscriptSentence[]> {
  if (!CONFIG.qianwenApiKey) {
    throw new Error("Missing QIANWEN_API_KEY in app/.env for audio transcription");
  }

  // 1. Extract audio stream (lossless copy for mp4/m4a, else compact aac m4a)
  onProgress?.("Extracting audio...");
  const audioOut = path.join(workDir, `_extract-${crypto.randomBytes(3).toString("hex")}.m4a`);
  try {
    try {
      await runFfmpeg(["-y", "-i", mediaPath, "-vn", "-c:a", "copy", audioOut]);
    } catch {
      await runFfmpeg(["-y", "-i", mediaPath, "-vn", "-c:a", "aac", "-b:a", "96k", audioOut]);
    }

    // 2. Get temporary OSS upload policy on Qianwen native endpoint (fallback to dashscope if needed)
    onProgress?.("Uploading audio to Qianwen temporary storage...");
    const fetchPolicy = async (baseUrl: string) => {
      const policyUrl = `${baseUrl}/uploads?action=getPolicy&model=${encodeURIComponent(
        CONFIG.models.asrFiletrans
      )}`;
      const polResp = await fetch(policyUrl, {
        headers: {
          Authorization: `Bearer ${CONFIG.qianwenApiKey}`,
          "Content-Type": "application/json",
        },
      });
      if (!polResp.ok) {
        throw new Error(
          `Upload policy failed (${polResp.status}): ${(await polResp.text()).slice(0, 300)}`
        );
      }
      const parsed = (await polResp.json()) as any;
      if (!parsed?.data?.upload_host) {
        throw new Error(`Invalid upload policy response: ${JSON.stringify(parsed).slice(0, 300)}`);
      }
      return parsed.data;
    };

    let policy: any;
    try {
      policy = await fetchPolicy(CONFIG.qianwenNativeBaseUrl);
    } catch {
      policy = await fetchPolicy("https://dashscope.aliyuncs.com/api/v1");
    }

    const fileName = `${crypto.randomBytes(4).toString("hex")}-${path.basename(audioOut)}`;
    const ossKey = `${policy.upload_dir}/${fileName}`;
    const form = new FormData();
    form.append("OSSAccessKeyId", policy.oss_access_key_id);
    form.append("Signature", policy.signature);
    form.append("policy", policy.policy);
    form.append("x-oss-object-acl", policy.x_oss_object_acl);
    form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite);
    form.append("key", ossKey);
    form.append("success_action_status", "200");
    form.append("file", new Blob([fs.readFileSync(audioOut)], { type: "audio/mp4" }), fileName);

    const upResp = await fetch(policy.upload_host, { method: "POST", body: form });
    if (!upResp.ok) {
      throw new Error(`OSS upload failed (${upResp.status}): ${(await upResp.text()).slice(0, 300)}`);
    }
    const ossUrl = `oss://${ossKey}`;

    // 3. Submit async Filetrans job
    onProgress?.("Transcribing via Qwen-Audio 3.1 Filetrans...");
    const subResp = await fetch(
      `${CONFIG.qianwenNativeBaseUrl}/services/audio/asr/transcription`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${CONFIG.qianwenApiKey}`,
          "Content-Type": "application/json",
          "X-DashScope-Async": "enable",
          "X-DashScope-OssResourceResolve": "enable",
        },
        body: JSON.stringify({
          model: CONFIG.models.asrFiletrans,
          input: { file_urls: [ossUrl] },
          parameters: {},
        }),
      }
    );
    const subJson = (await subResp.json()) as any;
    const taskId = subJson.output?.task_id;
    if (!subResp.ok || !taskId) {
      throw new Error(`Filetrans submit failed: ${JSON.stringify(subJson).slice(0, 400)}`);
    }

    // 4. Poll until SUCCEEDED (max 20 min, tolerating transient network blips)
    let taskResult: any;
    const pollStart = Date.now();
    let transientErrors = 0;
    while (true) {
      if (Date.now() - pollStart > 20 * 60 * 1000) {
        throw new Error(`Filetrans task ${taskId} timed out after 20 minutes`);
      }
      await new Promise((r) => setTimeout(r, 2500));
      try {
        const poll = await fetch(`${CONFIG.qianwenNativeBaseUrl}/tasks/${taskId}`, {
          headers: { Authorization: `Bearer ${CONFIG.qianwenApiKey}` },
        });
        if (!poll.ok) {
          throw new Error(`Poll HTTP ${poll.status}`);
        }
        taskResult = await poll.json();
        transientErrors = 0;
      } catch (err) {
        transientErrors++;
        if (transientErrors >= 5) throw err;
        continue;
      }
      const status = taskResult.output?.task_status;
      onProgress?.(`Transcribing (${status})...`);
      if (status === "SUCCEEDED") break;
      if (status === "FAILED" || status === "CANCELED") {
        throw new Error(`Filetrans ${status}: ${JSON.stringify(taskResult)}`);
      }
    }

    const subRes = taskResult.output.results?.[0];
    if (!subRes || subRes.subtask_status !== "SUCCEEDED") {
      throw new Error(`Filetrans subtask failed: ${JSON.stringify(subRes)}`);
    }
    const dlResp = await fetch(subRes.transcription_url);
    if (!dlResp.ok) {
      throw new Error(`Failed to download transcription JSON (${dlResp.status})`);
    }
    const json = (await dlResp.json()) as any;

    const rawSentences: Array<{ begin_time: number; end_time: number; text: string }> =
      json.transcripts?.[0]?.sentences || [];
    return rawSentences
      .filter((s) => s.text && s.text.trim())
      .map((s, idx) => ({
        id: idx + 1,
        startMs: s.begin_time ?? 0,
        endMs: s.end_time ?? 0,
        text: s.text.trim(),
      }));
  } finally {
    try {
      if (fs.existsSync(audioOut)) fs.unlinkSync(audioOut);
    } catch {}
  }
}

export interface RealtimeAsrCallbacks {
  onInterim: (text: string, beginMs: number) => void;
  onFinal: (sentence: TranscriptSentence) => void;
  onStatus: (status: "connecting" | "connected" | "reconnecting" | "closed", detail?: string) => void;
}

export class RealtimeAsrSession {
  private ws: WebSocket | null = null;
  private taskId = "";
  private ready = false;
  private stopped = false;
  private nextSentenceId = 1;
  private baseOffsetMs = 0;
  private totalSentBytes = 0;
  private lastConfirmedEndMs = 0;
  private pendingChunks: Buffer[] = [];
  private callbacks: RealtimeAsrCallbacks;
  private consecutiveFailures = 0;
  private finishResolver: (() => void) | null = null;

  constructor(callbacks: RealtimeAsrCallbacks, initialSentenceCount = 0) {
    this.callbacks = callbacks;
    this.nextSentenceId = initialSentenceCount + 1;
  }

  start(): void {
    if (!CONFIG.qianwenApiKey) {
      this.stopped = true;
      this.callbacks.onStatus("closed", "Missing QIANWEN_API_KEY in app/.env");
      return;
    }
    this.stopped = false;
    this.consecutiveFailures = 0;
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;
    this.ready = false;
    this.taskId = crypto.randomUUID();
    this.callbacks.onStatus(this.baseOffsetMs > 0 ? "reconnecting" : "connecting");

    const ws = new WebSocket(CONFIG.qianwenAsrWsUrl, {
      headers: { Authorization: `Bearer ${CONFIG.qianwenApiKey}` },
    });
    this.ws = ws;

    ws.on("open", () => {
      try {
        ws.send(
          JSON.stringify({
            header: { action: "run-task", task_id: this.taskId, streaming: "duplex" },
            payload: {
              input: {},
              task_group: "audio",
              task: "asr",
              function: "recognition",
              model: CONFIG.models.asrStreaming,
              parameters: {
                format: "pcm",
                sample_rate: 16000,
                heartbeat: true,
              },
            },
          })
        );
      } catch {}
    });

    ws.on("message", (raw) => {
      try {
        const msg = JSON.parse(raw.toString("utf8"));
        const ev = msg.header?.event;
        if (ev === "task-started") {
          this.ready = true;
          this.consecutiveFailures = 0;
          this.callbacks.onStatus("connected");
          // Flush any audio buffered while connecting/reconnecting
          while (this.pendingChunks.length > 0 && ws.readyState === WebSocket.OPEN) {
            const c = this.pendingChunks.shift()!;
            try {
              ws.send(c);
            } catch {
              break;
            }
          }
        } else if (ev === "result-generated") {
          const s = msg.payload?.output?.sentence;
          if (!s || s.heartbeat || !s.text) return;
          const absBegin = this.baseOffsetMs + (s.begin_time ?? 0);
          const absEnd = this.baseOffsetMs + (s.end_time ?? 0);
          if (s.sentence_end) {
            this.lastConfirmedEndMs = Math.max(this.lastConfirmedEndMs, absEnd);
            this.callbacks.onFinal({
              id: this.nextSentenceId++,
              startMs: absBegin,
              endMs: absEnd,
              text: s.text.trim(),
            });
          } else {
            this.callbacks.onInterim(s.text.trim(), absBegin);
          }
        } else if (ev === "task-finished") {
          if (this.finishResolver) {
            const done = this.finishResolver;
            this.finishResolver = null;
            done();
          }
          try {
            ws.close();
          } catch {}
        } else if (ev === "task-failed") {
          const reason = msg.header?.error_message || "ASR task failed";
          this.consecutiveFailures++;
          if (this.finishResolver) {
            const done = this.finishResolver;
            this.finishResolver = null;
            done();
          }
          this.callbacks.onStatus("reconnecting", reason);
          try {
            ws.close();
          } catch {}
        }
      } catch {}
    });

    ws.on("error", (err) => {
      if (!this.stopped) {
        this.callbacks.onStatus("reconnecting", err.message);
      }
    });

    ws.on("close", () => {
      this.ready = false;
      if (this.finishResolver) {
        const done = this.finishResolver;
        this.finishResolver = null;
        done();
      }
      if (this.stopped) {
        this.callbacks.onStatus("closed");
        return;
      }
      this.consecutiveFailures++;
      if (this.consecutiveFailures > 8) {
        this.stopped = true;
        this.callbacks.onStatus("closed", "ASR stopped after repeated connection failures");
        return;
      }
      // Advance baseOffsetMs so resumed timestamps stay monotonic
      const sentDurationMs = Math.round((this.totalSentBytes / 32000) * 1000);
      this.baseOffsetMs = Math.max(this.lastConfirmedEndMs, sentDurationMs);
      this.callbacks.onStatus("reconnecting", "Connection dropped; reconnecting...");
      const delay = Math.min(5000, 1000 * this.consecutiveFailures);
      setTimeout(() => this.connect(), delay);
    });
  }

  sendPcmChunk(pcm: Buffer): void {
    if (this.stopped) return;
    this.totalSentBytes += pcm.length;
    if (this.ready && this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(pcm);
      } catch {}
    } else {
      // Keep last ~30 seconds buffered during reconnect
      this.pendingChunks.push(pcm);
      if (this.pendingChunks.length > 300) this.pendingChunks.shift();
    }
  }

  async stop(): Promise<void> {
    if (this.stopped && !this.finishResolver) return;
    this.stopped = true;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.callbacks.onStatus("closed");
      return;
    }
    await new Promise<void>((resolve) => {
      const ws = this.ws!;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.finishResolver = null;
        try {
          if (ws.readyState === WebSocket.OPEN) ws.close();
        } catch {}
        resolve();
      };
      this.finishResolver = done;
      const timer = setTimeout(done, 4000);
      ws.once("close", done);
      try {
        ws.send(
          JSON.stringify({
            header: { action: "finish-task", task_id: this.taskId, streaming: "duplex" },
            payload: { input: {} },
          })
        );
      } catch {
        done();
      }
    });
  }
}
