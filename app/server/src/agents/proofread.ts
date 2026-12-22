import { loadPrompt } from "../config.js";
import type { NoteBlock, TranscriptSentence } from "../types.js";
import { uiText } from "../validate.js";
import type { TextModel } from "./note-run.js";

/** The words of a block as a reader sees them, labels in the picture included. */
export const blockText = (b: NoteBlock, max = 1200) => `${b.title}\n${uiText(b.ui ?? "", max)}`;

const DIGITS: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** "三百二十" → 320, "八百" → 800. Larger units (万, 亿) stay words, as they do beside digits. */
function chineseNumber(word: string): number | null {
  if (![...word].some((c) => c in UNITS)) return word.length === 1 ? (DIGITS[word] ?? null) : null;
  let sum = 0;
  let digit = 1;
  for (const c of word) {
    if (c in DIGITS) digit = DIGITS[c];
    else (sum += digit * UNITS[c]), (digit = 0);
  }
  return sum + (word.at(-1)! in DIGITS ? digit : 0);
}

/** Every number in a text, however it is written, as plain digits. */
export function numbersIn(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(/\d[\d,]*(?:\.\d+)?/g)) out.add(String(Number(m[0].replace(/,/g, ""))));
  for (const m of text.matchAll(/[零〇一二两三四五六七八九十百千]+/g)) {
    const n = chineseNumber(m[0]);
    if (n !== null) out.add(String(n));
  }
  return out;
}

/** Numbers a block shows although nobody said them. Small ones are counts and steps of a drawing. */
export function inventedNumbers(b: NoteBlock, said: Set<string>): string[] {
  const shown = [...blockText(b, 5000).matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => String(Number(m[0].replace(/,/g, ""))));
  return [...new Set(shown)].filter((n) => (Number(n) > 9 || n.includes(".")) && !said.has(n));
}

/** Lines such as "b12 | what is wrong", for the blocks that were asked about. */
export function complaints(answer: string, ids: Set<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of answer.matchAll(/^[\s\-*[#]*(b\d+)\]?\s*[|:：]\s*(.+)$/gm)) {
    if (ids.has(m[1]) && !/^ok\b/i.test(m[2])) out.set(m[1], [out.get(m[1]), m[2].trim()].filter(Boolean).join(" "));
  }
  return out;
}

async function ask(model: TextModel, prompt: string, text: string): Promise<string> {
  let answer = "";
  await model(loadPrompt(prompt), text, (delta) => void (answer += delta));
  return answer;
}

/**
 * Reads finished blocks twice: as someone who was not at the talk, and against what was said. Tells for each
 * block with a problem what it is. A check that fails is left out; the note is there either way.
 */
export async function proofread(opts: {
  /** A new one for each check, so that both can run at once. */
  model: (name: string) => TextModel;
  blocks: NoteBlock[];
  before: NoteBlock[];
  sentences: TranscriptSentence[];
  transcript: string;
  terms: string;
}): Promise<Map<string, string>> {
  const { blocks } = opts;
  const ids = new Set(blocks.map((b) => b.id));
  const list = blocks.map((b) => `[${b.id}] ${blockText(b)}`).join("\n\n");
  const known = opts.before.map((b) => blockText(b, 500)).join("\n\n") || "(nothing: this is the beginning)";
  const answers = await Promise.allSettled([
    ask(opts.model("reader"), "cold-reader.md", `READ BEFORE:\n${known}\n\nBLOCKS:\n${list}`),
    ask(opts.model("facts"), "fact-check.md", `TRANSCRIPT:\n${opts.transcript}\n\nTERMS:\n${opts.terms}\n\nBLOCKS:\n${list}`),
  ]);
  const out = new Map<string, string>();
  const add = (id: string, text: string) => out.set(id, [out.get(id), text].filter(Boolean).join("\n"));
  const labels = ["A reader who was not there: ", "Against the transcript: "];
  answers.forEach((a, i) => a.status === "fulfilled" && complaints(a.value, ids).forEach((text, id) => add(id, labels[i] + text)));
  const said = numbersIn(opts.sentences.map((s) => s.text).join("\n"));
  for (const b of blocks) {
    if ((blockText(b, 5000).match(/讲者|主讲人|作者|讲的人|\b[Tt]he (?:speaker|author)\b/g) ?? []).length > 1)
      add(b.id, "It keeps saying that the speaker says so. Tell the matter itself; name the source once at most, where it is an opinion or a guess.");
    const made = inventedNumbers(b, said);
    if (made.length) add(b.id, `Nobody said these numbers: ${made.join(", ")}. Take them out, also from the picture.`);
  }
  return out;
}
