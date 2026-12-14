#!/usr/bin/env node
/**
 * Spike V3 & V4 — Incremental Live Visual Notes ("边录边长") + Synthetic Correction Test
 * Uses real TiDB 33-min Chinese SRT (~2-min chunks, ~17 rounds) per 软件开发计划 §6.
 * V4 injects ONE clearly labeled [SYNTHETIC TEST ONLY] correction line to test `replace`.
 */
import fs from "node:fs";
import path from "node:path";
import { loadEnv, chatComplete, OUT_DIR } from "./lib/env.mjs";
import { parseSrt, fmtMs, formatNumberedLines } from "./lib/srt.mjs";
import { validateBlock } from "./lib/validate-block.mjs";

const MEDIA_DIR =
  "/Users/kmg/Library/Mobile Documents/iCloud~md~obsidian/Documents/myjsnotes/实用人机交互/讲座视频素材";
const TIDB_SRT = path.join(
  MEDIA_DIR,
  "BILI_BV1pb421Y74c_MySQL 又不是不能用，为什么用 TiDB_ - 冯光普丨TiDB 地区交流活动成都站_zh.srt"
);

const MODE = process.argv[2] === "v4" ? "v4" : "v3"; // "v3" or "v4"
const cfg = loadEnv();
const allSentences = parseSrt(TIDB_SRT);

// For V4 ONLY: inject a clearly synthetic speaker correction near minute 14 targeting R01/R04
// NEVER used as research data — purely tests `replace` targeting logic.
let sentences = allSentences.map((s) => ({ ...s }));
let syntheticCorrectionId = null;
if (MODE === "v4") {
  const insertIdx = sentences.findIndex((s) => s.startMs >= 10 * 60 * 1000);
  const targetIdx = insertIdx === -1 ? Math.floor(sentences.length / 2) : insertIdx;
  const refTime = sentences[targetIdx].startMs;
  sentences.splice(targetIdx, 0, {
    id: 0,
    startMs: refTime - 100,
    endMs: refTime - 10,
    text: "打断一下，纠正我前面第 6 分钟讲错的一个地方：我刚才把 MySQL 常见维护痛点里的『单表扩展受限』说成了『MySQL 完全不支持分库分表』，其实我说错了，正确表述应该是 MySQL 可以通过中间件做分库分表，只是运维复杂度大幅上升。",
  });
  // Re-index cleanly
  sentences = sentences.map((s, i) => ({ ...s, id: i + 1 }));
  syntheticCorrectionId = targetIdx + 1;
  console.log(`[V4] Injected synthetic correction at sentence #${syntheticCorrectionId} (${fmtMs(refTime)})`);
}

// Group into ~2-minute chunks
const CHUNK_MS = 120 * 1000;
const rounds = [];
let cur = [];
let nextCutoff = CHUNK_MS;
for (const s of sentences) {
  cur.push(s);
  if (s.endMs >= nextCutoff) {
    rounds.push(cur);
    cur = [];
    while (nextCutoff <= s.endMs) nextCutoff += CHUNK_MS;
  }
}
if (cur.length) rounds.push(cur);
console.log(`[${MODE.toUpperCase()}] Loaded ${sentences.length} sentences -> ${rounds.length} rounds (~2 min each) | model=${cfg.models.liveBlock}`);

const SYSTEM_PROMPT = `You are generating incremental visual notes for a live technical talk in real time.
Each round receives ~2 minutes of newly transcribed numbered sentences, plus the existing sections/blocks (title + plain bullet points only).

STRICT RULES (enforced programmatically):
1. Return ONLY a valid JSON object matching:
   {
     "op": "add" | "replace" | "none",
     "newSection": { "id": "s1", "title": "..." } | null,
     "targetBlockId": "b1" | null,
     "reason": "short explanation when op=replace, e.g. '讲者在 14:00 纠正了单表阈值数字'",
     "conflictSentences": [startId, endId] | null,
     "block": {
       "id": "b1",
       "section": "s1",
       "title": "Concise block title in talk language",
       "html": "<div class=\\"card\\">...optional clean inline <svg viewBox=\\"0 0 420 120\\">...</svg>...</div>",
       "plain": ["Bullet 1 matching visual/diagram content", "Bullet 2"],
       "sources": [{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]
     } | null
   }
2. op="add": Use for new topics, details, examples, OR later caveats/qualifications.
   IMPORTANT: If the speaker later adds applicability conditions, caveats, or limitations (e.g. "并不是所有场景都适合 TiDB", "适用前提"), DO NOT use "replace"! Use op="add" with kind="caveat" so the earlier block stays untouched!
3. op="replace": ONLY use when the speaker explicitly contradicts/corrects an earlier factual claim (e.g. "前面讲错了", "纠正一下"). Must provide targetBlockId, reason, and conflictSentences. Never replace more than 1 block.
4. op="none": Use when these 2 minutes contain only greetings, filler, or nothing worth noting.
5. HTML/SVG hygiene: NO <script>, NO <img>, NO external URLs, NO inline on* handlers, NO box-shadow/drop-shadow, NO emoji, NO thick border-left (>=3px). Every <svg> MUST have a viewBox.
6. Every sentence ID in sources MUST exist in the provided sentences (prefer the new round's sentence IDs).`;

const sections = [];
const blocks = [];
const logEntries = [];
const seenSentenceIds = new Set();

function nextBlockId() {
  return `b${blocks.length + 1}`;
}
function nextSectionId() {
  return `s${sections.length + 1}`;
}

async function runRound(roundIdx, roundSentences, prevContext) {
  for (const s of roundSentences) seenSentenceIds.add(s.id);
  const existingSummary = {
    sections,
    blocks: blocks.map((b) => ({ id: b.id, section: b.section, title: b.title, plain: b.plain })),
    nextAvailableIds: { section: nextSectionId(), block: nextBlockId() },
  };

  const userContent = `EXISTING NOTE OUTLINE (DO NOT rewrite untouched blocks):
${JSON.stringify(existingSummary, null, 2)}

PREVIOUS CONTEXT (last ${prevContext.length} sentences):
${formatNumberedLines(prevContext)}

NEW TRANSCRIPT CHUNK (Round ${roundIdx + 1}/${rounds.length}, ${fmtMs(roundSentences[0].startMs)}-${fmtMs(roundSentences.at(-1).endMs)}):
${formatNumberedLines(roundSentences)}`;

  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];

  let attempt = 0;
  let lastErrors = [];
  let totalMs = 0;
  let usageTotal = { prompt_tokens: 0, completion_tokens: 0 };

  while (attempt < 2) {
    attempt++;
    const res = await chatComplete(cfg, {
      model: cfg.models.liveBlock,
      messages,
      jsonMode: true,
      enableThinking: false,
      temperature: 0.15,
      maxTokens: 2048,
    });
    totalMs += res.totalMs;
    if (res.usage) {
      usageTotal.prompt_tokens += res.usage.prompt_tokens || 0;
      usageTotal.completion_tokens += res.usage.completion_tokens || 0;
    }

    let parsed;
    try {
      parsed = JSON.parse(res.content);
    } catch (e) {
      lastErrors = [`Invalid JSON: ${e.message}`];
      messages.push({ role: "assistant", content: res.content });
      messages.push({ role: "user", content: `Validation failed: ${lastErrors.join("; ")}. Return valid JSON only.` });
      continue;
    }

    const op = parsed.op;
    if (!["add", "replace", "none"].includes(op)) {
      lastErrors = [`Invalid op: ${op}`];
    } else if (op === "none") {
      return { op: "none", attempt, totalMs, usage: usageTotal, errors: [] };
    } else if (op === "replace") {
      const targetIdx = blocks.findIndex((b) => b.id === parsed.targetBlockId);
      const errs = [];
      if (targetIdx === -1) errs.push(`targetBlockId ${parsed.targetBlockId} not found`);
      if (!parsed.reason) errs.push("replace requires reason");
      if (!Array.isArray(parsed.conflictSentences) || parsed.conflictSentences.length !== 2) {
        errs.push("replace requires conflictSentences [startId, endId]");
      }
      if (parsed.block) {
        parsed.block.id = parsed.targetBlockId || parsed.block.id;
        errs.push(...validateBlock(parsed.block, seenSentenceIds));
      } else {
        errs.push("replace requires replacement block");
      }
      if (errs.length === 0) {
        const oldBlock = blocks[targetIdx];
        const updated = { ...parsed.block, section: oldBlock.section, rev: (oldBlock.rev || 1) + 1 };
        blocks[targetIdx] = updated;
        return {
          op: "replace",
          targetBlockId: updated.id,
          reason: parsed.reason,
          conflictSentences: parsed.conflictSentences,
          oldTitle: oldBlock.title,
          newTitle: updated.title,
          attempt,
          totalMs,
          usage: usageTotal,
          errors: [],
        };
      }
      lastErrors = errs;
    } else if (op === "add") {
      const block = parsed.block;
      if (block) {
        block.id = nextBlockId();
        if (parsed.newSection && parsed.newSection.title) {
          const secId = nextSectionId();
          block.section = secId;
        } else if (!sections.some((s) => s.id === block.section)) {
          block.section = sections.length ? sections.at(-1).id : nextSectionId();
        }
      }
      const errs = validateBlock(block, seenSentenceIds);
      if (errs.length === 0) {
        if (parsed.newSection && parsed.newSection.title && !sections.some((s) => s.id === block.section)) {
          sections.push({ id: block.section, title: parsed.newSection.title });
        } else if (sections.length === 0) {
          sections.push({ id: block.section, title: block.title });
        }
        blocks.push({ ...block, rev: 1 });
        return {
          op: "add",
          blockId: block.id,
          section: block.section,
          title: block.title,
          kinds: block.sources.map((s) => s.kind),
          hasSvg: /<svg\b/i.test(block.html || ""),
          attempt,
          totalMs,
          usage: usageTotal,
          errors: [],
        };
      }
      lastErrors = errs;
    }

    if (attempt < 2) {
      messages.push({ role: "assistant", content: res.content });
      messages.push({
        role: "user",
        content: `Validation errors: ${lastErrors.join("; ")}. Fix and return ONLY valid JSON.`,
      });
    } else {
      // Fallback to text-only add if plain exists, per 软件开发计划 §5.2
      if (parsed?.op === "add" && parsed.block?.plain?.length) {
        const fbSec = sections.length ? sections.at(-1).id : nextSectionId();
        if (!sections.length) sections.push({ id: fbSec, title: parsed.block.title || "Notes" });
        const fbBlock = {
          id: nextBlockId(),
          section: fbSec,
          title: parsed.block.title || `Round ${roundIdx + 1}`,
          html: "",
          plain: parsed.block.plain,
          sources: [{ sentences: [roundSentences[0].id, roundSentences.at(-1).id], kind: "main" }],
          rev: 1,
          fallbackTextOnly: true,
        };
        blocks.push(fbBlock);
        return {
          op: "add-fallback",
          blockId: fbBlock.id,
          title: fbBlock.title,
          attempt,
          totalMs,
          usage: usageTotal,
          errors: lastErrors,
        };
      }
      return { op: "failed", attempt, totalMs, usage: usageTotal, errors: lastErrors };
    }
  }
}

// Snapshot hashes of untouched blocks to prove programmatic immutability
let prevSnapshots = new Map();
let unexpectedMutations = 0;

for (let i = 0; i < rounds.length; i++) {
  const prevCtx = i > 0 ? rounds[i - 1].slice(-4) : [];
  const res = await runRound(i, rounds[i], prevCtx);

  // Verify immutability of every block not explicitly targeted by `replace`
  for (const [bid, snap] of prevSnapshots.entries()) {
    if (res.op === "replace" && res.targetBlockId === bid) continue;
    const curBlock = blocks.find((b) => b.id === bid);
    if (!curBlock || JSON.stringify(curBlock) !== snap) {
      unexpectedMutations++;
    }
  }
  prevSnapshots = new Map(blocks.map((b) => [b.id, JSON.stringify(b)]));

  const entry = {
    round: i + 1,
    timeRange: `${fmtMs(rounds[i][0].startMs)}-${fmtMs(rounds[i].at(-1).endMs)}`,
    ...res,
  };
  logEntries.push(entry);
  console.log(
    `[${MODE.toUpperCase()}] R${String(i + 1).padStart(2, "0")} (${entry.timeRange}) | op=${entry.op} | ${(entry.totalMs / 1000).toFixed(1)}s | ${entry.blockId || entry.targetBlockId || "-"} ${entry.title || entry.newTitle || ""} ${entry.kinds ? "[" + entry.kinds.join(",") + "]" : ""} ${entry.reason ? "reason=" + entry.reason : ""}`
  );
}

const logPath = path.join(OUT_DIR, `${MODE}-log.jsonl`);
const notePath = path.join(OUT_DIR, `${MODE}-note.live.json`);
const reportPath = path.join(OUT_DIR, `${MODE}-report.json`);

fs.writeFileSync(logPath, logEntries.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
fs.writeFileSync(notePath, JSON.stringify({ sections, blocks }, null, 2), "utf8");

const roundTimes = logEntries.map((e) => e.totalMs);
const report = {
  mode: MODE,
  model: cfg.models.liveBlock,
  roundsCount: rounds.length,
  sectionsCount: sections.length,
  blocksCount: blocks.length,
  opCounts: logEntries.reduce((acc, e) => ((acc[e.op] = (acc[e.op] || 0) + 1), acc), {}),
  unexpectedMutations,
  svgBlocks: blocks.filter((b) => /<svg\b/i.test(b.html || "")).length,
  caveatBlocks: blocks
    .filter((b) => b.sources?.some((s) => s.kind === "caveat"))
    .map((b) => ({ id: b.id, title: b.title, sources: b.sources })),
  replaces: logEntries.filter((e) => e.op === "replace"),
  syntheticCorrectionId,
  roundTimeMs: {
    avg: Math.round(roundTimes.reduce((a, b) => a + b, 0) / roundTimes.length),
    max: Math.max(...roundTimes),
  },
  totalTokens: {
    prompt: logEntries.reduce((a, e) => a + (e.usage?.prompt_tokens || 0), 0),
    completion: logEntries.reduce((a, e) => a + (e.usage?.completion_tokens || 0), 0),
  },
};
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), "utf8");
console.log(`\n[${MODE.toUpperCase()}] Summary:`, JSON.stringify(report, null, 2));
