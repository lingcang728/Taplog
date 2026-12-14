#!/usr/bin/env node
/**
 * Spike V7 — Import 40-min MP4 (E01) -> ffmpeg audio extract -> Qianwen Filetrans async ASR
 * Model: qwen-audio-3.1-asr-flash-filetrans
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadEnv, OUT_DIR } from "./lib/env.mjs";
import { fmtMs } from "./lib/srt.mjs";

const MEDIA_DIR =
  "/Users/kmg/Library/Mobile Documents/iCloud~md~obsidian/Documents/myjsnotes/实用人机交互/讲座视频素材";
const E01_MP4 = path.join(
  MEDIA_DIR,
  "YT_B6NdfWzB8Qg_Hidden trade-offs in distributed architectures.mp4"
);
const AUDIO_OUT = path.join(OUT_DIR, "v7-e01-audio.m4a");
const REPORT_PATH = path.join(OUT_DIR, "v7-report.json");
const TRANSCRIPT_OUT = path.join(OUT_DIR, "v7-e01-transcript.json");

const cfg = loadEnv();
const t0 = Date.now();

// 1. Extract audio with ffmpeg (stream copy AAC if already m4a/aac, fast & lossless)
console.log("[V7] Extracting audio from E01 40-min MP4 via ffmpeg...");
const tExtract0 = Date.now();
const ff = spawnSync("ffmpeg", ["-y", "-i", E01_MP4, "-vn", "-c:a", "copy", AUDIO_OUT], {
  encoding: "utf8",
});
if (ff.status !== 0) {
  throw new Error(`ffmpeg extract failed: ${ff.stderr.slice(-400)}`);
}
const extractMs = Date.now() - tExtract0;
const audioBytes = fs.statSync(AUDIO_OUT).size;
console.log(`[V7] Extracted ${(audioBytes / 1024 / 1024).toFixed(2)} MB in ${(extractMs / 1000).toFixed(2)}s`);

// 2. Get temporary OSS upload policy (try Qianwen native endpoint first, fallback to dashscope.aliyuncs.com per audio-transcribe doc)
async function getUploadPolicy(baseUrl) {
  const url = `${baseUrl}/uploads?action=getPolicy&model=${encodeURIComponent(cfg.models.asrFiletrans)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
  });
  const text = await resp.text();
  if (!resp.ok) throw new Error(`Policy ${baseUrl} HTTP ${resp.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text).data;
}

const tUpload0 = Date.now();
let policyBase = cfg.nativeBaseUrl;
let policy;
try {
  policy = await getUploadPolicy(cfg.nativeBaseUrl);
} catch (err) {
  console.log(`[V7] Native policy endpoint unavailable (${err.message.slice(0, 120)}), trying dashscope upload endpoint...`);
  policyBase = "https://dashscope.aliyuncs.com/api/v1";
  policy = await getUploadPolicy(policyBase);
}

const fileName = path.basename(AUDIO_OUT);
const ossKey = `${policy.upload_dir}/${fileName}`;
const form = new FormData();
form.append("OSSAccessKeyId", policy.oss_access_key_id);
form.append("Signature", policy.signature);
form.append("policy", policy.policy);
form.append("x-oss-object-acl", policy.x_oss_object_acl);
form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite);
form.append("key", ossKey);
form.append("success_action_status", "200");
form.append("file", new Blob([fs.readFileSync(AUDIO_OUT)], { type: "audio/mp4" }), fileName);

const upResp = await fetch(policy.upload_host, { method: "POST", body: form });
if (!upResp.ok) {
  throw new Error(`OSS upload failed HTTP ${upResp.status}: ${(await upResp.text()).slice(0, 300)}`);
}
const ossUrl = `oss://${ossKey}`;
const uploadMs = Date.now() - tUpload0;
console.log(`[V7] Uploaded temp audio via ${policyBase} in ${(uploadMs / 1000).toFixed(2)}s`);

// 3. Submit async Filetrans job to Qianwen AI Platform
const tAsr0 = Date.now();
const subResp = await fetch(`${cfg.nativeBaseUrl}/services/audio/asr/transcription`, {
  method: "POST",
  headers: {
    Authorization: `Bearer ${cfg.apiKey}`,
    "Content-Type": "application/json",
    "X-DashScope-Async": "enable",
    "X-DashScope-OssResourceResolve": "enable",
  },
  body: JSON.stringify({
    model: cfg.models.asrFiletrans,
    input: { file_urls: [ossUrl] },
    parameters: { language_hints: ["en"] },
  }),
});
const subJson = await subResp.json();
if (!subResp.ok || !subJson.output?.task_id) {
  throw new Error(`Filetrans submit failed HTTP ${subResp.status}: ${JSON.stringify(subJson).slice(0, 400)}`);
}
const taskId = subJson.output.task_id;
console.log(`[V7] Submitted task_id=${taskId} (model=${cfg.models.asrFiletrans}). Polling...`);

// 4. Poll until SUCCEEDED
let taskResult;
while (true) {
  await new Promise((r) => setTimeout(r, 3000));
  const pollResp = await fetch(`${cfg.nativeBaseUrl}/tasks/${taskId}`, {
    headers: { Authorization: `Bearer ${cfg.apiKey}` },
  });
  taskResult = await pollResp.json();
  const st = taskResult.output?.task_status;
  console.log(`[V7] status=${st} (${((Date.now() - tAsr0) / 1000).toFixed(1)}s)`);
  if (st === "SUCCEEDED") break;
  if (st === "FAILED" || st === "CANCELED") {
    throw new Error(`Filetrans task ${st}: ${JSON.stringify(taskResult)}`);
  }
}
const asrMs = Date.now() - tAsr0;

// 5. Download transcription JSON
const subRes = taskResult.output.results?.[0];
if (!subRes || subRes.subtask_status !== "SUCCEEDED") {
  throw new Error(`Subtask failed: ${JSON.stringify(subRes)}`);
}
const dlResp = await fetch(subRes.transcription_url);
const transcriptJson = await dlResp.json();
fs.writeFileSync(TRANSCRIPT_OUT, JSON.stringify(transcriptJson, null, 2), "utf8");

const sentences = transcriptJson.transcripts?.[0]?.sentences || [];
const durationMs = transcriptJson.properties?.original_duration_in_milliseconds || 0;
const report = {
  model: cfg.models.asrFiletrans,
  submitEndpoint: `${cfg.nativeBaseUrl}/services/audio/asr/transcription`,
  uploadPolicyEndpoint: policyBase,
  taskId,
  sourceFile: path.basename(E01_MP4),
  audioSizeMB: Number((audioBytes / 1024 / 1024).toFixed(2)),
  audioDuration: fmtMs(durationMs),
  extractMs,
  uploadMs,
  asrMs,
  totalMs: Date.now() - t0,
  sentenceCount: sentences.length,
  hasTimestamps: sentences.every((s) => typeof s.begin_time === "number" && typeof s.end_time === "number"),
  sampleFirst: sentences.slice(0, 2).map((s) => ({ time: `${fmtMs(s.begin_time)}-${fmtMs(s.end_time)}`, text: s.text })),
  sampleLast: sentences.slice(-2).map((s) => ({ time: `${fmtMs(s.begin_time)}-${fmtMs(s.end_time)}`, text: s.text })),
};
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2), "utf8");
console.log("\n[V7] Summary:", JSON.stringify(report, null, 2));
