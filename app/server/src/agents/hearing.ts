import { loadPrompt } from "../config.js";
import type { TranscriptSentence } from "../types.js";
import type { TextModel } from "./note-run.js";

export interface Correction {
  sentence: number;
  heard: string;
  right: string;
}

/** Lines such as "12 | my sequel | MySQL", as far as they name words that do stand in that sentence. */
export function corrections(answer: string, sentences: TranscriptSentence[]): Correction[] {
  const byId = new Map(sentences.map((s) => [s.id, s.text]));
  const out: Correction[] = [];
  for (const m of answer.matchAll(/^\W*(\d+)\s*\|\s*(.+?)\s*\|\s*(.+?)\s*$/gm)) {
    const [sentence, heard, right] = [Number(m[1]), m[2], m[3]];
    const sane = heard !== right && right.length <= heard.length * 2 + 8 && !/[()（）|]/.test(right);
    if (sane && byId.get(sentence)?.includes(heard)) out.push({ sentence, heard, right });
  }
  return out;
}

/**
 * What to believe of several readings: what two readers say, or what turns a word that stands nowhere else
 * into a name that does.
 */
export function agreed(readings: Correction[][], sentences: TranscriptSentence[]): Correction[] {
  const votes = new Map<string, { c: Correction; n: number }>();
  for (const reading of readings) {
    for (const c of new Map(reading.map((c) => [JSON.stringify(c), c])).values()) {
      const key = JSON.stringify(c);
      votes.set(key, { c, n: (votes.get(key)?.n ?? 0) + 1 });
    }
  }
  const elsewhere = (c: Correction, word: string) => sentences.filter((s) => s.id !== c.sentence && s.text.includes(word)).length;
  const known = (c: Correction) => c.right.length > 1 && elsewhere(c, c.right) > 1 && !elsewhere(c, c.heard);
  const done = new Set<string>();
  return [...votes.values()]
    .sort((a, b) => b.n - a.n)
    .filter(({ c, n }) => n > 1 || known(c))
    .filter(({ c }) => {
      const place = `${c.sentence}|${c.heard}`;
      return !done.has(place) && done.add(place);
    })
    .map(({ c }) => c);
}

export const correct = (sentences: TranscriptSentence[], list: Correction[]): TranscriptSentence[] =>
  sentences.map((s) => {
    const own = list.filter((c) => c.sentence === s.id);
    return own.length ? { ...s, text: own.reduce((text, c) => text.replaceAll(c.heard, c.right), s.text) } : s;
  });

/** What has come back once all have, or a moment after more than half have: a stuck request must not hold up the rest. */
export function most<T>(runs: Promise<T>[], grace = 2500): Promise<T[]> {
  return new Promise((done) => {
    const got: T[] = [];
    let open = runs.length;
    let timer: NodeJS.Timeout | undefined;
    const end = () => (clearTimeout(timer), done([...got]));
    const next = () => {
      if (--open === 0) end();
      else if (open < runs.length / 2) timer ??= setTimeout(end, grace);
    };
    for (const run of runs) run.then((x) => void got.push(x), () => {}).then(next);
  });
}

/**
 * Speech recognition mishears names, and a note copies them. Several readers look for such words at the same
 * time, then look again at the corrected text: once a name stands right in the places where it is easy to
 * tell, the hard ones show. It takes a few seconds. Readers that fail are left out.
 */
export async function hear(
  model: (name: string) => TextModel,
  sentences: TranscriptSentence[]
): Promise<{ sentences: TranscriptSentence[]; corrections: Correction[] }> {
  let now = sentences;
  const all: Correction[] = [];
  for (const readers of [3, 5]) {
    // What was misheard once was misheard elsewhere too, as another word: the second look is told which names.
    const names = new Map<string, Set<string>>();
    for (const c of all) names.set(c.right, (names.get(c.right) ?? new Set()).add(c.heard));
    const hint = [...names].map(([right, heard]) => `- ${right} (stood there as: ${[...heard].join(", ")})`).join("\n");
    const text =
      now.map((s) => `${s.id} | ${s.text}`).join("\n") +
      (hint ? `\n\nALREADY PUT RIGHT ABOVE:\n${hint}\n\nThe same names may stand in more places, misheard as quite ordinary words. Read every sentence that makes a claim about something, or quotes one, and ask whether one of these names was really said there.` : "");
    const readings = await most(
      Array.from({ length: readers }, async (_, i) => {
        let answer = "";
        await model(`hear-${readers}-${i}`)(loadPrompt("mishearings.md"), text, (delta) => void (answer += delta));
        return corrections(answer, now);
      })
    );
    const list = agreed(readings, now);
    now = correct(now, list);
    all.push(...list);
  }
  return { sentences: now, corrections: all };
}
