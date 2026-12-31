import fs from "node:fs";
import path from "node:path";
import { DATA_DIR, getRequestContext } from "./config.js";
import { workspaceDir } from "./store.js";

/** What the listener chooses about their notes. Used from the next block that is written. */
export interface Settings {
  /** The language of the notes; "talk" follows the speaker. */
  noteLang: "talk" | "zh" | "en";
  /** How much is explained in words next to a picture. */
  detail: "short" | "normal" | "full";
  /** Write the whole note again, in order, when a recording ends. */
  autoFinal: boolean;
}

const CHOICES = {
  noteLang: ["talk", "zh", "en"],
  detail: ["short", "normal", "full"],
  autoFinal: [true, false],
} as const;

const DEFAULTS: Settings = { noteLang: "talk", detail: "normal", autoFinal: true };

function settingsFile(): string {
  const { workspaceId } = getRequestContext();
  return workspaceId
    ? path.join(workspaceDir(workspaceId), "settings.json")
    : path.join(DATA_DIR, "settings.json");
}

/** Only known choices; anything else keeps the value it had. */
export function clean(input: unknown, base: Settings = DEFAULTS): Settings {
  const given = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = { ...base };
  for (const [k, allowed] of Object.entries(CHOICES)) if ((allowed as readonly unknown[]).includes(given[k])) out[k] = given[k];
  return out as unknown as Settings;
}

export function readSettings(): Settings {
  try {
    return clean(JSON.parse(fs.readFileSync(settingsFile(), "utf8")));
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(change: unknown): Settings {
  const next = clean(change, readSettings());
  const f = settingsFile();
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(next, null, 2), "utf8");
  return next;
}

/** The language most of a talk is in. Counted here: a model that reads Chinese rules tends to answer in Chinese,
 * whatever the talk is in. Only told apart as far as the notes need it. */
export function spokenLanguage(texts: string[]): string | null {
  const all = texts.join(" ");
  const kana = all.match(/[\u3040-\u30ff]/g)?.length ?? 0;
  const han = all.match(/[\u3400-\u9fff]/g)?.length ?? 0;
  const latin = all.match(/[A-Za-z\u00c0-\u024f]+/g)?.length ?? 0;
  if (han + kana + latin < 6) return null;
  // One spoken word is about one and a half Chinese characters.
  if ((han + kana) / 1.5 <= latin) return /\b(the|and|of|to|is)\b/i.test(all) ? "English" : null;
  return kana > han * 0.2 ? "Japanese" : "Chinese (simplified characters)";
}

const LANGUAGE = { zh: "Simplified Chinese", en: "English" };

/** The choices as the last words of a system prompt, where they win over the general rules. */
export function choicesPrompt(spoken: string[] = [], s: Settings = readSettings()): string {
  const heard = spokenLanguage(spoken);
  const lines = [
    s.noteLang === "talk"
      ? heard
        ? `Language: this talk is in ${heard}. Write everything in ${heard}: titles, sections, topics, tags, labels in drawings, explanations and @@plain, from the first block to the last. That these rules and examples are partly in another language changes nothing.`
        : "Language: write everything in the main language of the talk, the one most sentences are spoken in. Single foreign words do not change it, and it stays the same from the first block to the last."
      : `Language: write everything in ${LANGUAGE[s.noteLang]}, whatever language the talk is in: titles, labels in drawings, explanations, quotations and @@plain. Translate what the speaker says; keep names, product names, code and terms that are normally not translated.`,
    s.detail === "short"
      ? "Explanation: one or two sentences per block. Choose less to say; what is said stays complete, with its subject, and new names and terms are still introduced."
      : s.detail === "full"
        ? "Explanation: four to six sentences per block; also say why it is so and when it does not hold, as far as the speaker does."
        : "",
  ];
  return `# What the listener chose (wins over everything above)\n\n${lines.filter(Boolean).map((l) => `- ${l}`).join("\n")}`;
}
