#!/usr/bin/env node
/**
 * Spike V1 — Real-time Streaming ASR on E03 (first 5 minutes at 1x real-time)
 * Model: qwen-audio-3.1-asr-flash-streaming via wss://maas.qianwenaiapi.com/api-ws/v1/inference
 * Includes heartbeat + auto-reconnect with timestamp offset per 软件开发计划 §5.1.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import WebSocket from "ws";
import { loadEnv, OUT_DIR } from "./lib/env.mjs";
import { parseSrt, fmtMs } from "./lib/srt.mjs";

const MEDIA_DIR =
  "/Users/kmg/Library/Mobile Documents/iCloud~md~obsidian/Documents/myjsnotes/实用人机交互/讲座视频素材";
const E03_MP4 = path.join(
  MEDIA_DIR,
  "YT_S1tN9a4Proc_A friendly introduction to distributed training.mp4"
);
const E03_SRT = path.join(
  MEDIA_DIR,
  "YT_S1tN9a4Proc_A friendly introduction to distributed training_en.srt"
);

const DURATION_SEC = Number(process.env.V1_SECONDS || 300); // 5 minutes
const PCM_PATH = path.join(OUT_DIR, `v1-e03-${DURATION_SEC}s.pcm`);
const JSONL_PATH = path.join(OUT_DIR, "v1-transcript.jsonl");
const REPORT_PATH = path.join(OUT_DIR, "v1-report.json");

const cfg = loadEnv();

console.log(`[V1] Extracting first ${DURATION_SEC}s of E03 to 16kHz mono PCM...`);
const ff = spawnSync(
  "ffmpeg",
  ["-y", "-i", E03_MP4, "-t", String(DURATION_SEC), "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", PCM_PATH],
  { encoding: "utf8" }
);
if (ff.status !== 0) throw new Error(`ffmpeg failed: ${ff.stderr.slice(-500)}`);

const pcmBuf = fs.readFileSync(PCM_PATH);
const totalAudioMs = Math.round((pcmBuf.length / 32000) * 1000);
console.log(`[V1] Extracted PCM: ${(pcmBuf.length / 1024).toFixed(1)} KB (${(totalAudioMs / 1000).toFixed(1)}s)`);

fs.writeFileSync(JSONL_PATH, "", "utf8");

const finalSentences = [];
let interimCount = 0;
let reconnectCount = 0;
const disconnectLogs = [];
const globalStartWallMs = Date.now();

function runSession(startByteOffset) {
  return new Promise((resolve, reject) => {
    const taskId = crypto.randomUUID();
    const baseAudioOffsetMs = Math.round((startByteOffset / 32000) * 1000);
    let sessionStartWallMs = 0;
    let bytesSent = startByteOffset;
    let lastConfirmedEndMs = baseAudioOffsetMs;
    let finishedCleanly = false;
    let stoppedSending = false;

    const ws = new WebSocket(cfg.asrWsUrl, {
      headers: { Authorization: `Bearer ${cfg.apiKey}` },
    });

    ws.on("open", () => {
      console.log(
        `[V1] Connected (offset=${fmtMs(baseAudioOffsetMs)}, reconnects=${reconnectCount}) | model=${cfg.models.asrStreaming}`
      );
      ws.send(
        JSON.stringify({
          header: { action: "run-task", task_id: taskId, streaming: "duplex" },
          payload: {
            input: {},
            task_group: "audio",
            task: "asr",
            function: "recognition",
            model: cfg.models.asrStreaming,
            parameters: {
              format: "pcm",
              sample_rate: 16000,
              language_hints: ["en"],
              heartbeat: true,
            },
          },
        })
      );
    });

    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8"));
      const ev = msg.header?.event;
      if (ev === "task-started") {
        sessionStartWallMs = Date.now();
        console.log(`[V1] task-started -> streaming from ${fmtMs(baseAudioOffsetMs)} at 1x real-time...`);
        pumpAudio().catch((err) => {
          stoppedSending = true;
          try { ws.close(); } catch {}
          reject(err);
        });
      } else if (ev === "result-generated") {
        const s = msg.payload?.output?.sentence;
        if (!s || s.heartbeat || !s.text) return;
        if (s.sentence_end) {
          const absBegin = baseAudioOffsetMs + (s.begin_time ?? 0);
          const absEnd = baseAudioOffsetMs + (s.end_time ?? 0);
          const sessionElapsedMs = Date.now() - sessionStartWallMs;
          const latencyMs = typeof s.end_time === "number" ? sessionElapsedMs - s.end_time : null;
          lastConfirmedEndMs = Math.max(lastConfirmedEndMs, absEnd);
          const rec = {
            id: finalSentences.length + 1,
            begin_time: absBegin,
            end_time: absEnd,
            text: s.text.trim(),
            latencyMs,
          };
          finalSentences.push(rec);
          fs.appendFileSync(JSONL_PATH, JSON.stringify(rec) + "\n", "utf8");
          if (finalSentences.length % 5 === 0 || finalSentences.length <= 3) {
            console.log(
              `[V1] #${rec.id} [${fmtMs(rec.begin_time)}-${fmtMs(rec.end_time)}] lat=${rec.latencyMs}ms | ${rec.text.slice(0, 75)}`
            );
          }
        } else {
          interimCount++;
        }
      } else if (ev === "task-finished") {
        finishedCleanly = true;
        console.log(`[V1] task-finished cleanly! Total final sentences=${finalSentences.length}`);
        try { ws.close(); } catch {}
        resolve({ done: true, nextByteOffset: pcmBuf.length });
      } else if (ev === "task-failed") {
        stoppedSending = true;
        const reason = msg.header?.error_message || JSON.stringify(msg);
        disconnectLogs.push({ at: fmtMs(lastConfirmedEndMs), event: "task-failed", reason });
        console.warn(`[V1] task-failed at ${fmtMs(lastConfirmedEndMs)}: ${reason}`);
        try { ws.close(); } catch {}
        resolve({ done: false, nextByteOffset: Math.floor((lastConfirmedEndMs / 1000) * 32000) & ~1 });
      }
    });

    ws.on("error", (err) => {
      stoppedSending = true;
      disconnectLogs.push({ at: fmtMs(lastConfirmedEndMs), event: "ws-error", reason: err.message });
      console.warn(`[V1] ws error at ${fmtMs(lastConfirmedEndMs)}: ${err.message}`);
    });

    ws.on("close", (code, reasonBuf) => {
      stoppedSending = true;
      if (finishedCleanly) return;
      const reason = reasonBuf?.toString("utf8") || "";
      disconnectLogs.push({ at: fmtMs(lastConfirmedEndMs), event: "ws-close", code, reason });
      console.warn(`[V1] ws closed unexpectedly at ${fmtMs(lastConfirmedEndMs)} (code=${code} reason=${reason})`);
      const resumeOffset = Math.max(startByteOffset + 3200, Math.floor((lastConfirmedEndMs / 1000) * 32000) & ~1);
      if (bytesSent >= pcmBuf.length && lastConfirmedEndMs >= totalAudioMs - 3000) {
        resolve({ done: true, nextByteOffset: pcmBuf.length });
      } else {
        resolve({ done: false, nextByteOffset: Math.min(resumeOffset, pcmBuf.length) });
      }
    });

    async function pumpAudio() {
      const CHUNK_BYTES = 3200; // 100ms
      const CHUNK_MS = 100;
      let chunkIdx = 0;
      while (bytesSent < pcmBuf.length && !stoppedSending && ws.readyState === WebSocket.OPEN) {
        const slice = pcmBuf.subarray(bytesSent, Math.min(bytesSent + CHUNK_BYTES, pcmBuf.length));
        ws.send(slice);
        bytesSent += slice.length;
        chunkIdx++;
        const targetWall = sessionStartWallMs + chunkIdx * CHUNK_MS;
        const wait = targetWall - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      }
      if (!stoppedSending && ws.readyState === WebSocket.OPEN) {
        console.log(`[V1] Audio stream complete (${((Date.now() - globalStartWallMs) / 1000).toFixed(1)}s wall). Sending finish-task...`);
        ws.send(
          JSON.stringify({
            header: { action: "finish-task", task_id: taskId, streaming: "duplex" },
            payload: { input: {} },
          })
        );
      }
    }
  });
}

let cursor = 0;
while (cursor < pcmBuf.length && reconnectCount <= 5) {
  const res = await runSession(cursor);
  if (res.done || res.nextByteOffset >= pcmBuf.length) break;
  reconnectCount++;
  cursor = res.nextByteOffset;
  console.log(`[V1] Reconnecting (#${reconnectCount}) from ${fmtMs(Math.round((cursor / 32000) * 1000))}...`);
  await new Promise((r) => setTimeout(r, 800));
}

// Compare against official E03 SRT (sample up to 30 evenly spaced sentences)
const refSrt = parseSrt(E03_SRT).filter((c) => c.startMs < DURATION_SEC * 1000);
const latencies = finalSentences.map((s) => s.latencyMs).filter((x) => typeof x === "number");
const sortedLat = [...latencies].sort((a, b) => a - b);
const avgLat = latencies.length ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
const p50Lat = sortedLat.length ? sortedLat[Math.floor(sortedLat.length * 0.5)] : null;
const p95Lat = sortedLat.length ? sortedLat[Math.floor(sortedLat.length * 0.95)] : null;

const sampleCount = Math.min(30, finalSentences.length);
const samples = [];
for (let i = 0; i < sampleCount; i++) {
  const idx = Math.floor((i * finalSentences.length) / sampleCount);
  const s = finalSentences[idx];
  const overlappingRef = refSrt
    .filter((c) => c.endMs >= s.begin_time - 1000 && c.startMs <= s.end_time + 1000)
    .map((c) => c.text)
    .join(" ");
  samples.push({
    id: s.id,
    time: `${fmtMs(s.begin_time)}-${fmtMs(s.end_time)}`,
    asr: s.text,
    officialSrt: overlappingRef,
  });
}

const report = {
  model: cfg.models.asrStreaming,
  endpoint: cfg.asrWsUrl,
  durationSec: DURATION_SEC,
  finalSentenceCount: finalSentences.length,
  interimEventCount: interimCount,
  reconnectCount,
  disconnectLogs,
  hasSentenceTimestamps: finalSentences.every(
    (s) => typeof s.begin_time === "number" && typeof s.end_time === "number"
  ),
  latencyMs: { avg: avgLat, p50: p50Lat, p95: p95Lat, max: sortedLat.at(-1) ?? null },
  samples30: samples,
};
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
console.log("[V1] Summary:", JSON.stringify({ ...report, samples30: `(${samples.length} pairs saved)` }, null, 2));
