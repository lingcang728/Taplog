#!/usr/bin/env node
/**
 * Spike V5 (Full Wetype + Classroom Visual Note Edition)
 * Feeds the FULL unabridged app/prompts/visual-note-rules.md + rewrite-plan.md + rewrite-section.md
 * Renders using the EXACT tidb-notes-demo.html / wetype-visual-note visual style (Google Sans, Lucide, #F4F6F7/#FFFFFF, 16px radius).
 * Usage: node v5-rewrite-compare.mjs [modelId]   (defaults to MODEL_REWRITE_A = MiniMax/MiniMax-M4)
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnv, chatComplete, APP_DIR, OUT_DIR } from "./lib/env.mjs";
import { parseSrt, fmtMs, formatNumberedLines } from "./lib/srt.mjs";
import { validateBlock } from "./lib/validate-block.mjs";

const MEDIA_DIR =
  "/Users/kmg/Library/Mobile Documents/iCloud~md~obsidian/Documents/myjsnotes/实用人机交互/讲座视频素材";
const E03_SRT = path.join(
  MEDIA_DIR,
  "YT_S1tN9a4Proc_A friendly introduction to distributed training_en.srt"
);

const cfg = loadEnv();
const targetModel = process.argv[2] || cfg.models.rewriteA;
const sentences = parseSrt(E03_SRT);
const validIds = new Set(sentences.map((s) => s.id));
const fullTranscript = formatNumberedLines(sentences);
const totalDurationMs = sentences.at(-1).endMs;

const FULL_RULES = fs.readFileSync(path.join(APP_DIR, "prompts/visual-note-rules.md"), "utf8");
const PLAN_SPEC = fs.readFileSync(path.join(APP_DIR, "prompts/rewrite-plan.md"), "utf8");
const SECTION_SPEC = fs.readFileSync(path.join(APP_DIR, "prompts/rewrite-section.md"), "utf8");

function extractJson(str) {
  let s = str.trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) s = fenced[1].trim();
  // Strip any leading/trailing non-JSON chatter if present
  const firstObj = s.indexOf("{");
  const lastObj = s.lastIndexOf("}");
  if (firstObj !== -1 && lastObj !== -1) s = s.slice(firstObj, lastObj + 1);
  return JSON.parse(s);
}

const tStart = Date.now();
let promptTokens = 0;
let completionTokens = 0;
const validationErrorLog = [];

console.log(`[V5-FULL] Model=${targetModel} | Talk=E03 (${sentences.length} cues, ${fmtMs(totalDurationMs)})`);

// Stage 1: Full-talk blueprint with full unabridged visual-note rules
const planRes = await chatComplete(cfg, {
  model: targetModel,
  jsonMode: true,
  stream: true,
  enableThinking: true,
  reasoningEffort: targetModel.toLowerCase().includes("minimax") ? "low" : null,
  temperature: 0.25,
  maxTokens: 16000,
  messages: [
    { role: "system", content: `${FULL_RULES}\n\n---\n\n${PLAN_SPEC}` },
    {
      role: "user",
      content: `Full numbered transcript (${sentences.length} sentences, ${fmtMs(totalDurationMs)}):\n${fullTranscript}`,
    },
  ],
});
console.log(`[V5-FULL] Plan raw len=${planRes.content.length} | usage=${JSON.stringify(planRes.usage)}`);
promptTokens += planRes.usage?.prompt_tokens || 0;
completionTokens += planRes.usage?.completion_tokens || 0;

const planObj = extractJson(planRes.content);
const metaPlan = planObj.plan || {};
const planSections = Array.isArray(planObj) ? planObj : planObj.sections || [];
console.log(
  `[V5-FULL] Plan ready in ${(planRes.totalMs / 1000).toFixed(1)}s | sections=${planSections.length} | theme=${metaPlan.palette?.theme || "default"} | cues=${metaPlan.colorCues || ""}`
);

// Stage 2: Per-section generation with full unabridged rules + palette context
async function generateSection(sec) {
  const needed = new Set();
  for (const b of sec.blocks || []) {
    for (const src of b.sources || []) {
      const [s, e] = src.sentences || [1, 1];
      for (let k = Math.max(1, s - 6); k <= Math.min(sentences.length, e + 6); k++) needed.add(k);
    }
  }
  const excerpt = sentences.filter((s) => needed.has(s.id));
  let secJson = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await chatComplete(cfg, {
      model: targetModel,
      jsonMode: true,
      stream: true,
      enableThinking: false,
      reasoningEffort: targetModel.toLowerCase().includes("minimax") ? "low" : null,
      temperature: 0.25,
      maxTokens: 16000,
      messages: [
        { role: "system", content: `${FULL_RULES}\n\n---\n\n${SECTION_SPEC}` },
        {
          role: "user",
          content: `TALK PLAN & PALETTE:\n${JSON.stringify(metaPlan, null, 2)}\n\nVALID SENTENCE ID RANGE: 1..${sentences.length}\n\nSECTION TO GENERATE (scope all custom CSS under .sec-${sec.id}):\n${JSON.stringify(sec, null, 2)}\n\nTRANSCRIPT EXCERPTS:\n${formatNumberedLines(excerpt)}`,
        },
      ],
    });
    promptTokens += res.usage?.prompt_tokens || 0;
    completionTokens += res.usage?.completion_tokens || 0;
    console.log(`  [V5-FULL] ${sec.id} (${sec.title.slice(0, 34)}) in ${(res.totalMs / 1000).toFixed(1)}s (${res.content.length} chars)`);
    try {
      secJson = extractJson(res.content);
      break;
    } catch (e) {
      if (attempt === 2) throw e;
    }
  }
  const rawBlocks = Array.isArray(secJson) ? secJson : secJson.blocks || [];
  const outBlocks = [];
  for (const blk of rawBlocks) {
    blk.section = sec.id;
    const errs = validateBlock(blk, validIds);
    if (errs.length > 0) {
      validationErrorLog.push({ id: blk.id, errs });
      blk.validationErrors = errs;
    }
    outBlocks.push(blk);
  }
  return { id: sec.id, title: sec.title, sectionCss: secJson.sectionCss || "", blocks: outBlocks };
}

const builtSections = [];
for (let i = 0; i < planSections.length; i += 2) {
  const batch = planSections.slice(i, i + 2);
  builtSections.push(...(await Promise.all(batch.map(generateSection))));
}

const allBlocks = builtSections.flatMap((s) => s.blocks);
const covered = new Set();
for (const b of allBlocks) {
  for (const src of b.sources || []) {
    const [s, e] = src.sentences || [];
    for (let k = s; k <= e; k++) covered.add(k);
  }
}

const pal = metaPlan.palette || {};
const theme = pal.theme || "#17808E";
const themeSoft = pal.themeSoft || "#DCEFF1";
const c1 = pal.c1 || "#7656C6";
const c1Soft = pal.c1Soft || "#ECE6F9";
const c2 = pal.c2 || "#C25419";
const c2Soft = pal.c2Soft || "#FBE8DC";
const c3 = pal.c3 || "#5A8A2B";
const c3Soft = pal.c3Soft || "#E8F1DC";

function fmtSources(sources) {
  return (sources || [])
    .map((x) => {
      const [s, e] = x.sentences || [];
      const sObj = sentences[s - 1];
      const eObj = sentences[e - 1];
      const t = sObj && eObj ? `${fmtMs(sObj.startMs)}–${fmtMs(eObj.endMs)}` : `${s}-${e}`;
      const label = x.kind === "caveat" ? "Later caveat" : x.kind === "again" ? "Revisited" : x.kind === "example" ? "Example" : "Main";
      return `<span class="src-pill k-${x.kind}">${label} · ${t}</span>`;
    })
    .join(" ");
}

const customCss = builtSections.map((s) => s.sectionCss).filter(Boolean).join("\n");

// Exact visual shell matching tidb-notes-demo.html + wetype-visual-note
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${metaPlan.title || "A friendly introduction to distributed training"} · Visual Notes</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Google+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<script src="https://cdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js"></script>
<style>
:root {
  --bg: #F4F6F7;
  --paper: #FFFFFF;
  --ink: #1C2329;
  --ink2: #3A444D;
  --muted: #6A757F;
  --line: #DCE2E6;
  --soft: #EDF1F3;
  --theme: ${theme};
  --theme-soft: ${themeSoft};
  --c1: ${c1};
  --c1-soft: ${c1Soft};
  --c2: ${c2};
  --c2-soft: ${c2Soft};
  --c3: ${c3};
  --c3-soft: ${c3Soft};
  --again: #7656C6;
  --again-soft: #ECE6F9;
  --caveat: #C25419;
  --caveat-soft: #FBE8DC;
  --example: #5A8A2B;
  --example-soft: #E8F1DC;
  --radius: 16px;
  --font: "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111518; --paper: #1A2025; --ink: #E7EBEE; --ink2: #C3CBD2; --muted: #8E99A3; --line: #2C353C; --soft: #222A30;
    --theme: ${pal.themeDark || "#4FC1CF"}; --theme-soft: ${pal.themeSoftDark || "#163338"};
    color-scheme: dark;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font-family: var(--font); font-size: 15.5px; line-height: 1.75; font-variant-numeric: tabular-nums; }
.lucide { width: 16px; height: 16px; stroke-width: 2; flex: none; display: inline-block; vertical-align: -2px; }
main { max-width: 720px; margin: 0 auto; padding: 48px 24px 100px; }
.kicker { font-size: 12.5px; color: var(--theme); letter-spacing: .1em; text-transform: uppercase; font-weight: 500; }
h1 { font-size: 30px; line-height: 1.28; margin: 6px 0 10px; font-weight: 600; text-wrap: balance; }
.meta { color: var(--muted); font-size: 13.5px; }
.lead { color: var(--ink2); margin: 14px 0 0; max-width: 42em; }
.part { padding-top: 52px; }
.ph { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
.ph .num { font-family: var(--mono); font-size: 13px; padding: 2px 8px; border-radius: 7px; background: var(--theme-soft); color: var(--theme); font-weight: 600; }
.ph h2 { font-size: 20px; margin: 0; line-height: 1.4; font-weight: 600; }
.ph::after { content: ""; flex: 1; height: 1px; background: var(--line); }
.blk { margin: 20px 0 28px; }
.blk-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 10px; }
.blk-title { font-size: 16.5px; font-weight: 600; color: var(--ink); margin: 0; }
.src-pills { display: flex; gap: 6px; flex-wrap: wrap; }
.src-pill { font-size: 11.5px; padding: 2px 8px; border-radius: 999px; background: var(--soft); color: var(--muted); }
.src-pill.k-main { background: var(--theme-soft); color: var(--theme); }
.src-pill.k-again { background: var(--again-soft); color: var(--again); }
.src-pill.k-caveat { background: var(--caveat-soft); color: var(--caveat); }
.src-pill.k-example { background: var(--example-soft); color: var(--example); }
p.bridge { margin: 0 0 12px; color: var(--ink2); }
figure.fig { margin: 12px 0; background: var(--paper); border: 1px solid var(--line); border-radius: var(--radius); padding: 18px 20px; }
.fig > svg, svg.diag-svg { display: block; max-width: 100%; height: auto; margin: 4px auto; }
mark.hl-y { background: #FEF3C7; color: #1C2329; padding: 0 4px; border-radius: 3px; }
mark.hl-g { background: #DCFCE7; color: #14532D; padding: 0 4px; border-radius: 3px; }
mark.hl-r { background: #FEE2E2; color: #7F1D1D; padding: 0 4px; border-radius: 3px; }
details.plain-toggle { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
details.plain-toggle summary { cursor: pointer; }
details.plain-toggle ul { margin: 6px 0 0; padding-left: 18px; }
${customCss}
</style>
</head>
<body>
<main>
  <div class="kicker">${metaPlan.kicker || "DISTRIBUTED ML · TENSORFLOW"}</div>
  <h1>${metaPlan.title || "A friendly introduction to distributed training"}</h1>
  <div class="meta">Nikita Namjoshi · 24:19 · Generated by ${targetModel}</div>
  ${metaPlan.lead ? `<p class="lead">${metaPlan.lead}</p>` : ""}
  ${builtSections
    .map(
      (sec, idx) => `<section class="part sec-${sec.id}">
    <div class="ph"><span class="num">0${idx + 1}</span><h2>${sec.title}</h2></div>
    ${sec.blocks
      .map(
        (b) => `<div class="blk" id="${b.id}">
      <div class="blk-head">
        <h3 class="blk-title">${b.title}</h3>
        <div class="src-pills">${fmtSources(b.sources)}</div>
      </div>
      <div class="blk-body">${b.html || ""}</div>
      <details class="plain-toggle"><summary>Plain text version (${(b.plain || []).length} points)</summary><ul>${(b.plain || []).map((p) => `<li>${p}</li>`).join("")}</ul></details>
    </div>`
      )
      .join("\n")}
  </section>`
    )
    .join("\n")}
</main>
<script>if (window.lucide) lucide.createIcons();</script>
</body>
</html>`;

const safeTag = targetModel.replace(/[^a-z0-9._-]+/gi, "_");
const outHtml = path.join(OUT_DIR, `v5-full-${safeTag}.html`);
const outReport = path.join(OUT_DIR, `v5-full-${safeTag}.json`);
fs.writeFileSync(outHtml, html, "utf8");

const summary = {
  model: targetModel,
  totalMs: Date.now() - tStart,
  planMs: planRes.totalMs,
  sectionsCount: builtSections.length,
  blocksCount: allBlocks.length,
  svgBlocksCount: allBlocks.filter((b) => /<svg\b/i.test(b.html || "")).length,
  caveatBlocksCount: allBlocks.filter((b) => b.sources?.some((s) => s.kind === "caveat")).length,
  invalidBlocks: validationErrorLog.length,
  validationErrorLog,
  coveragePct: Number(((covered.size / sentences.length) * 100).toFixed(1)),
  promptTokens,
  completionTokens,
  outHtml,
};
fs.writeFileSync(outReport, JSON.stringify(summary, null, 2), "utf8");
console.log("\n[V5-FULL] Summary:", JSON.stringify(summary, null, 2));
