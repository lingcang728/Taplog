#!/usr/bin/env node
/**
 * Spike V2 (Thinking Enabled) — Live Q&A benchmark comparing thinking=true on qwen3.8-flash vs qwen3.7-plus
 * Measures: reasoning latency, answer TTFT, total latency, citation validity, and refusal accuracy.
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnv, APP_DIR, OUT_DIR } from "./lib/env.mjs";
import { fmtMs } from "./lib/srt.mjs";

const cfg = loadEnv();
const TRANSCRIPT_PATH = path.join(OUT_DIR, "v1-transcript.jsonl");
const PROMPT_PATH = path.join(APP_DIR, "prompts/live-qa.md");
const REPORT_PATH = path.join(OUT_DIR, "v2-thinking-report.json");

const sentences = fs
  .readFileSync(TRANSCRIPT_PATH, "utf8")
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((l) => JSON.parse(l));
const byId = new Map(sentences.map((s) => [s.id, s]));
const transcriptText = sentences
  .map((s) => `[#${s.id} ${fmtMs(s.begin_time)}-${fmtMs(s.end_time)}] ${s.text}`)
  .join("\n");
const SYSTEM_PROMPT = fs.readFileSync(PROMPT_PATH, "utf8");

const QUESTIONS = [
  {
    id: "Q1",
    expectedCovered: true,
    question: "Why does the speaker say we need distributed training instead of training on a single device?",
  },
  {
    id: "Q2",
    expectedCovered: true,
    question: "What is the difference between data parallelism and model parallelism according to the talk?",
  },
  {
    id: "Q3",
    expectedCovered: true,
    question: "In data parallelism, if one GPU uses batch size 32, what happens to the effective batch size with 2 and 4 GPUs, and why does that help?",
  },
  {
    id: "Q4",
    expectedCovered: false,
    question: "Does the speaker compare TensorFlow MirroredStrategy with PyTorch FSDP or DeepSpeed ZeRO?",
  },
];

async function streamWithThinking(model, question) {
  const t0 = Date.now();
  const resp = await fetch(`${cfg.baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
      Connection: "close",
    },
    body: JSON.stringify({
      model,
      enable_thinking: true,
      temperature: 0.1,
      max_tokens: 1500,
      stream: true,
      stream_options: { include_usage: true },
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Transcript so far (${sentences.length} sentences):\n${transcriptText}\n\nQuestion: ${question}` },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${(await resp.text()).slice(0, 300)}`);

  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let reasoning = "";
  let content = "";
  let firstThinkMs = null;
  let answerTtftMs = null;
  let usage = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const obj = JSON.parse(payload);
        if (obj.usage) usage = obj.usage;
        const delta = obj.choices?.[0]?.delta || {};
        if (delta.reasoning_content) {
          if (firstThinkMs === null) firstThinkMs = Date.now() - t0;
          reasoning += delta.reasoning_content;
        }
        if (delta.content) {
          if (answerTtftMs === null) answerTtftMs = Date.now() - t0;
          content += delta.content;
        }
      } catch {}
    }
  }
  return {
    firstThinkMs,
    answerTtftMs: answerTtftMs ?? Date.now() - t0,
    totalMs: Date.now() - t0,
    reasoningChars: reasoning.length,
    answer: content.trim(),
    usage,
  };
}

const MODELS = [cfg.models.qa, cfg.models.liveBlock]; // qwen3.8-flash, qwen3.7-plus
const allResults = {};

for (const model of MODELS) {
  console.log(`\n=== V2 Thinking Benchmark: ${model} (enable_thinking=true) ===`);
  const rows = [];
  for (const q of QUESTIONS) {
    const r = await streamWithThinking(model, q.question);
    const citedIds = [...new Set([...r.answer.matchAll(/#(\d+)/g)].map((m) => Number(m[1])))];
    const allValid = citedIds.every((id) => byId.has(id));
    const refused = /not covered in the talk so far/i.test(r.answer);
    console.log(
      `[${model}] ${q.id} | thinkStart=${r.firstThinkMs}ms | ansTTFT=${r.answerTtftMs}ms | total=${r.totalMs}ms | reasonTok=${r.usage?.completion_tokens_details?.reasoning_tokens ?? "?"} | cites=${citedIds.join(",") || "none"} (valid=${allValid}) | refused=${refused}`
    );
    console.log(`   Answer: ${r.answer}`);
    rows.push({ ...q, ...r, citedIds, allValid, refused });
  }
  allResults[model] = {
    avgAnswerTtftMs: Math.round(rows.reduce((a, x) => a + x.answerTtftMs, 0) / rows.length),
    avgTotalMs: Math.round(rows.reduce((a, x) => a + x.totalMs, 0) / rows.length),
    rows,
  };
}

fs.writeFileSync(REPORT_PATH, JSON.stringify(allResults, null, 2), "utf8");
console.log("\nSaved:", REPORT_PATH);
