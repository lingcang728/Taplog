import { cited } from "../src/agents/qa-agent.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { agreed, correct, corrections, most } from "../src/agents/hearing.js";
import { complaints, inventedNumbers, numbersIn } from "../src/agents/proofread.js";
import type { NoteBlock, TranscriptSentence } from "../src/types.js";

const said = (...text: string[]): TranscriptSentence[] => text.map((t, i) => ({ id: i + 1, startMs: i * 1000, endMs: i * 1000 + 900, text: t }));
const block = (ui: string, title = "T"): NoteBlock => ({ id: "b1", section: "s1", title, sources: [{ sentences: [1, 1], kind: "main" }], plain: [], ui, rev: 1 });

test("a misheard name is put right only where readers agree or the name stands elsewhere", () => {
  const talk = said("I trust my sequel.", "MySQL is a database.", "MySQL is old.", "They sell a car.", "A car is fast.");
  const one = corrections("1 | my sequel | MySQL\n4 | a car | Oracle\n2 | not there | X\n3 | old | old (sure)", talk);
  assert.deepEqual(one, [{ sentence: 1, heard: "my sequel", right: "MySQL" }, { sentence: 4, heard: "a car", right: "Oracle" }]);
  assert.deepEqual(agreed([one], talk).map((c) => c.right), ["MySQL"], "one reader alone cannot bring in a new name");
  const two = agreed([one, one, []], talk);
  assert.equal(two.length, 2);
  const fixed = correct(talk, two);
  assert.deepEqual([fixed[0].text, fixed[3].text, fixed[4].text], ["I trust MySQL.", "They sell Oracle.", "A car is fast."]);
  assert.equal(talk[0].text, "I trust my sequel.", "the transcript itself stays");
});

test("a stuck reader does not hold up the others", async () => {
  const stuck = new Promise<number>(() => {});
  assert.deepEqual(await most([Promise.resolve(1), Promise.resolve(2), Promise.reject(new Error("x")), stuck], 20), [1, 2]);
  assert.deepEqual(await most([Promise.resolve(1), Promise.resolve(2)]), [1, 2]);
});

test("numbers nobody said are found, however the speaker's were written", () => {
  const heard = numbersIn("降到了0，有三五百次，三百二十个，1.5秒，800万，十几条，1,000 种，百分之五十");
  for (const n of ["0", "320", "1.5", "800", "1000", "50"]) assert.ok(heard.has(n), n);
  assert.deepEqual(inventedNumbers(block('<Stat value="99.97%" label="成功率" s="1-1" /><Text s="1-1">1.5 秒，分 3 步，320 个</Text>'), heard), ["99.97"]);
  assert.deepEqual(inventedNumbers(block('<Svg viewBox="0 0 640 300"><SvgText x="120" y="44" s="1-1">800 万</SvgText></Svg>'), heard), [], "places and sizes in a drawing are no claims");
});

test("only blocks that were asked about are written again", () => {
  const out = complaints("b12 | Who is he?\n- [b13] | OK\nb99 | elsewhere\nb12 | And when?", new Set(["b12", "b13"]));
  assert.deepEqual([...out], [["b12", "Who is he? And when?"]]);
  assert.equal(complaints("OK", new Set(["b12"])).size, 0);
});

test("only numbers in brackets point to the talk", () => {
  assert.deepEqual(cited("他先说了这个 [#3]，后来又说 [#12, #15][#3]。"), [3, 12, 15]);
  assert.deepEqual(cited("It was the #1 song, issue (#4)."), []);
  assert.deepEqual(cited("```py\nx = [#7\n]\n```\nAs the speaker says [#8]."), [8]);
});
