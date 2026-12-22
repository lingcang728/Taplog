import assert from "node:assert/strict";
import { choicesPrompt, clean, spokenLanguage } from "../src/settings.js";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { NoteParser, parseDirective } from "../src/agents/note-format.js";
import { type NoteKeeper, peopleNow, runBlocks, type TextModel } from "../src/agents/note-run.js";
import { NoteWriter } from "../src/agents/note-writer.js";
import { compose } from "../src/agents/rewrite-agent.js";
import { SentenceCutter } from "../src/asr.js";
import { DATA_DIR } from "../src/config.js";
import type { NoteBlock, NoteDocument, TranscriptSentence } from "../src/types.js";
import { repairUi } from "../src/validate.js";

const talk: TranscriptSentence[] = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, startMs: i * 5000, endMs: i * 5000 + 4500, text: `Sentence number ${i + 1}.` }));
const block = (id: string, title: string, range: [number, number], section = "s1"): NoteBlock => ({
  id, section, title, sources: [{ sentences: range, kind: "main" }], plain: [{ text: title, s: range }], ui: `<Text s="${range.join("-")}">${title}</Text>`, rev: 1,
});
/** Says `text` a few characters at a time, as a model does. */
const says = (text: string, size = 3): TextModel => async (_s, _p, on) => {
  for (let i = 0; i < text.length; i += size) on(text.slice(i, i + size));
};

test("a header is read wherever the stream is cut", () => {
  const src = "```\n@@section Waves\n@@idea a hill\n@@block Two hills | sums | 1-2, 5 again\n<Text s=\"1-2\">A @@ b</Text>\n@@plain\n- [1-2] A hill.\n```\n";
  for (const size of [1, 2, 7, 1000]) {
    const seen: string[] = [];
    let ui = "";
    const p = new NoteParser({ directive: (d) => seen.push(JSON.stringify(d)), text: (t) => (ui += t), plain: (l) => seen.push(JSON.stringify(l)) });
    for (let i = 0; i < src.length; i += size) p.push(src.slice(i, i + size));
    p.end();
    assert.equal(ui.trim(), '<Text s="1-2">A @@ b</Text>', `cut every ${size}`);
    assert.deepEqual(seen.map((x) => JSON.parse(x)), [
      { op: "section", title: "Waves" },
      { op: "block", title: "Two hills", topic: "sums", sources: [{ sentences: [1, 2], kind: "main" }, { sentences: [5, 5], kind: "again" }] },
      { text: "A hill.", s: [1, 2] },
    ]);
  }
  assert.equal(parseDirective("@@nonsense x"), null);
});

function keeper(log: string[]): NoteKeeper {
  let n = 0;
  return {
    section: (t) => log.push(`section ${t}`),
    begin: (d) => (d.op === "block" ? { block: { id: `b${++n}`, section: "s1", title: d.title, sources: d.sources, plain: [], rev: 1 }, sectionTitle: "S" } : null),
    save: (b) => log.push(`save ${b.id}`),
  };
}

test("one block at a time, and each one knows its sound before its first word", async () => {
  const log: string[] = [];
  const r = await runBlocks({
    model: says('@@section S\n@@block One | a | 1-2\n<Text s="1-2">First</Text>\n@@block Two | b | 3-99\n<Text s="3-99">Second</Text>\n'),
    system: "", prompt: "", shown: talk, fallback: [3, 4], keeper: keeper(log),
    events: { open: (d) => log.push(`open ${d.id} ${d.sources.map((s) => `${s.startMs}-${s.endMs}`)}`), text: (id) => log.at(-1) !== `text ${id}` && log.push(`text ${id}`), drop: (id) => log.push(`drop ${id}`) },
  });
  // Sentence 99 does not exist: that range is dropped, not guessed, until the block falls back to what it was written from.
  assert.deepEqual(log, ["section S", "open b1 0-9500", "text b1", "save b1", "open b2 ", "text b2", "save b2"]);
  assert.deepEqual(r.saved[1].sources, [{ sentences: [3, 4], kind: "main", startMs: 10000, endMs: 19500 }]);
  assert.doesNotMatch(r.saved[1].ui!, /99/);
});

test("a connection lost half way keeps what is readable", async () => {
  const log: string[] = [];
  const model: TextModel = async (_s, _p, on) => (on('@@block One | a | 1\n<Text s="1">Half a tho'), Promise.reject(new Error("gone")));
  await assert.rejects(runBlocks({ model, system: "", prompt: "", shown: talk, fallback: [1, 1], keeper: keeper(log), events: { open: () => {}, text: () => {}, drop: () => log.push("drop") } }), /gone/);
  assert.deepEqual(log, ["save b1"]);
});

const ids: string[] = [];
after(() => ids.forEach((id) => fs.rmSync(path.join(DATA_DIR, id), { recursive: true, force: true })));

test("the live writer never has two requests open and takes the earliest words first", async () => {
  const id = `t-test-${process.pid}`;
  ids.push(id);
  fs.mkdirSync(path.join(DATA_DIR, id), { recursive: true });
  let open = 0;
  let most = 0;
  const asked: number[] = [];
  const model: TextModel = async (_s, prompt, on) => {
    most = Math.max(most, ++open);
    const first = Number(/NEW SENTENCES:\n\[#(\d+)/.exec(prompt)![1]);
    asked.push(first);
    await new Promise((r) => setTimeout(r, 15));
    on(`@@section S\n@@block From ${first} | x | ${first}\n<Text s="${first}">Words</Text>\n`);
    open--;
  };
  let note: NoteDocument | undefined;
  const w = new NoteWriter(id, null, { open: () => {}, text: () => {}, drop: () => {}, status: () => {}, saved: (n) => (note = n) }, model);
  for (let i = 1; i <= talk.length; i++) w.feed(talk.slice(0, i)), await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 120));
  await w.close();
  assert.equal(most, 1);
  assert.deepEqual(asked, [...asked].sort((a, b) => a - b));
  assert.equal(asked[0], 1);
  assert.deepEqual(note!.blocks.map((b) => b.sources[0].sentences[0]), asked);
});

test("while the final note is written, old blocks stand only for the part not reached yet", () => {
  const base = { version: "live", generatedAt: "", sections: [{ id: "s1", title: "Old" }], blocks: [block("b1", "old 1", [1, 4]), block("b2", "old 2", [5, 8]), block("b3", "old 3", [9, 12])] } as NoteDocument;
  const plan = { title: "T", sections: [{ id: "s2", title: "New" }] } as any;
  const d = compose({ model: "m", plan, blocks: [block("b4", "new 1", [1, 5], "s2")] }, base, talk);
  assert.deepEqual(d.blocks.map((b) => b.id), ["b4", "b2", "b3"]);
  assert.deepEqual(d.blocks.map((b) => !!b.old), [false, true, true], "the page can tell old from new");
  assert.deepEqual(d.sections.map((s) => s.id), ["s2", "s1"]);
  assert.ok(d.blocks.every((b) => b.sources.every((s) => s.startMs !== undefined)));
});

test("sentence numbers the model made up never reach the page", () => {
  const ui = repairUi('<Card s="1-2"><Text s="40-41">x</Text><Text s={"2"}>y</Text></Card>', new Set([1, 2]), [1, 2]);
  assert.match(ui, /<Card s="1-2">/);
  assert.doesNotMatch(ui, /40|41/);
});

test("a long sentence is handed over as its words are fixed, without losing or repeating one", () => {
  const words = Array.from({ length: 60 }, (_, i) => ({ begin_time: i * 400, end_time: i * 400 + 380, text: `w${i}`, punctuation: i % 10 === 9 ? "。" : "" }));
  const cutter = new SentenceCutter();
  const parts: { text: string; lag: number }[] = [];
  for (let n = 1; n <= words.length; n++) {
    // The last seven words may still change, and do.
    const list = words.slice(0, n).map((w, i) => (i < n - 7 ? { ...w, fixed: true } : { ...w, text: `${w.text}?`, punctuation: "", fixed: false }));
    const now = list.at(-1)!.end_time;
    for (const d of cutter.take({ begin_time: 0, text: "", words: list }, false).done) parts.push({ text: d.text, lag: now - d.endMs });
  }
  assert.ok(parts.length >= 5 && parts.every((p) => p.lag <= 3000), JSON.stringify(parts));
  const last = cutter.take({ begin_time: 0, end_time: 24000, text: "", words }, true).done;
  assert.equal([...parts, ...last].map((d) => d.text).join(""), words.map((w) => w.text + w.punctuation).join(""));
  // The next sentence starts from its own beginning.
  assert.equal(cutter.take({ begin_time: 24000, end_time: 25000, text: "Next.", words: [{ begin_time: 24000, end_time: 25000, text: "Next." }] }, true).done[0].text, "Next.");
});

test("the language of a talk is counted, not guessed, and a choice of the listener wins", () => {
  assert.equal(spokenLanguage(["So today I want to talk about the Postbridge launch and what it is"]), "English");
  assert.equal(spokenLanguage(["我们先看一下 Agent 的 prompt 为什么会错位，然后再改"]), "Chinese (simplified characters)");
  assert.equal(spokenLanguage(["OK"]), null);
  const s = clean({ noteLang: "en", detail: "nonsense", people: "none" });
  assert.deepEqual(s, { noteLang: "en", detail: "normal", people: "none", autoFinal: true });
  const rules = choicesPrompt(["今天讲的是笔记软件的设计"], s);
  assert.match(rules, /everything in English/);
  assert.match(rules, /no people/);
  assert.match(choicesPrompt(["今天讲的是笔记软件的设计"], clean({})), /talk is in Chinese/);
});

test("the last blocks decide whether another person may be drawn", () => {
  const b = (ui: string): any => ({ ui });
  assert.match(peopleNow([b("<Person />"), b(""), b("")], "some"), /without any Person/);
  assert.match(peopleNow([b("<Person />"), b(""), b(""), b(""), b("")], "some"), /only if/);
  assert.match(peopleNow([], "none"), /none\. The listener/);
});
