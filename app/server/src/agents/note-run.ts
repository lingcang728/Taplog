import { Agent } from "@mariozechner/pi-agent-core";
import { createPiModel, loadPrompt } from "../config.js";
import { choicesPrompt, readSettings } from "../settings.js";
import type { NoteBlock, NoteDraft, NoteSource, PlainItem, TranscriptSentence } from "../types.js";
import { repairUi, uiText, validateBlock } from "../validate.js";
import { type Directive, NoteParser } from "./note-format.js";

/** Sends a prompt and hands on the answer as it is written. */
export type TextModel = (system: string, prompt: string, onText: (delta: string) => void) => Promise<void>;

/** A stream that goes quiet for this long is dead. Notes are written one after another, so a hanging
 * request would hold up everything behind it. */
const SILENCE_MS = 25_000;

export const modelWriter = (modelId: string, sessionId: string, signal?: AbortSignal, thinking: "off" | "low" | "medium" = "off"): TextModel => async (systemPrompt, prompt, onText) => {
  const { model, apiKey } = createPiModel(modelId);
  const agent = new Agent({
    // Thinking first would add some 20 seconds before the first word.
    initialState: { systemPrompt, model, thinkingLevel: thinking, tools: [] },
    getApiKey: () => apiKey,
    sessionId,
  });
  let silent = false;
  let timer: NodeJS.Timeout | undefined;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => ((silent = true), agent.abort()), SILENCE_MS);
  };
  agent.subscribe((ev) => {
    if (ev.type !== "message_update") return;
    alive();
    if (ev.assistantMessageEvent.type === "text_delta") onText(ev.assistantMessageEvent.delta);
  });
  alive();
  const stop = () => agent.abort();
  signal?.addEventListener("abort", stop);
  try {
    signal?.throwIfAborted();
    await agent.prompt(prompt);
    await agent.waitForIdle();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
  signal?.throwIfAborted();
  if (silent) throw new Error(`No answer from ${modelId} for ${SILENCE_MS / 1000} s`);
  if (agent.state.errorMessage) throw new Error(agent.state.errorMessage);
};

/** The rules both passes share: what a good block is, and how to write it down. */
export const noteSystemPrompt = (task: "live-notes.md" | "final-notes.md", talk: TranscriptSentence[]) =>
  [loadPrompt("visual-note-rules.md"), loadPrompt("note-format.md"), loadPrompt(task), choicesPrompt(talk.map((s) => s.text))].join("\n\n---\n\n");

/** People are easy to draw and soon all over a note. What the last blocks show decides, not the model's memory. */
export const peopleNow = (blocks: NoteBlock[], choice = readSettings().people): string =>
  choice === "none"
    ? "PEOPLE: none. The listener turned them off."
    : blocks.slice(-4).some((b) => b.ui?.includes("<Person"))
    ? "PEOPLE: one of the last blocks already shows a person. Draw this one without any Person: show the things, screens, places or numbers."
    : "PEOPLE: only if this part of the talk is about a person's feeling or a relationship. Otherwise none.";

/** What a page needs to draw a block while it is being written. */
export interface DraftEvents {
  open: (draft: NoteDraft, text: string) => void;
  text: (id: string, delta: string) => void;
  /** The block did not make it. A saved block closes its draft by itself. */
  drop: (id: string) => void;
}

/** Whoever keeps the note: decides where a block goes and saves it. */
export interface NoteKeeper {
  section: (title: string) => void;
  /** The block this header starts, or null to leave it out. `ui` holds what it already says. */
  begin: (d: Exclude<Directive, { op: "section" | "wait" }>) => { block: NoteBlock; sectionTitle: string } | null;
  save: (block: NoteBlock) => void;
  wait?: () => void;
}

export interface RunResult {
  saved: NoteBlock[];
  rejected: string[];
}

/** Joins ranges of one kind that touch or overlap, so a block has one line per stretch of talk. */
export function mergeSources(list: NoteSource[]): NoteSource[] {
  const out: NoteSource[] = [];
  for (const s of [...list].sort((a, b) => a.sentences[0] - b.sentences[0])) {
    const last = out.findLast((x) => x.kind === s.kind);
    if (last && s.sentences[0] <= last.sentences[1] + 1) last.sentences = [last.sentences[0], Math.max(last.sentences[1], s.sentences[1])];
    else out.push({ sentences: [...s.sentences], kind: s.kind });
  }
  return out;
}

/** Only ranges the model was really shown. A wrong number would tie a block to the wrong sound. */
function knownSources(list: NoteSource[], shown: Set<number>): NoteSource[] {
  return list.filter((s) => shown.has(s.sentences[0]) && shown.has(s.sentences[1]));
}

/** Adds the times, so nobody downstream has to guess them. */
export function timed(sources: NoteSource[], byId: Map<number, TranscriptSentence>): NoteSource[] {
  return sources.map((s) => ({ ...s, startMs: byId.get(s.sentences[0])!.startMs, endMs: byId.get(s.sentences[1])!.endMs }));
}

/**
 * One request to the model, turned into blocks. The recording, an import and the final note all go
 * through here, so they look and behave the same: one block after another, each shown while written.
 */
export async function runBlocks(opts: {
  model: TextModel;
  system: string;
  prompt: string;
  /** The sentences in the prompt. */
  shown: TranscriptSentence[];
  /** Where new material comes from when a block does not say. */
  fallback: [number, number];
  /** The first words of the answer are here. */
  answering?: () => void;
  keeper: NoteKeeper;
  events: DraftEvents;
}): Promise<RunResult> {
  const { keeper, events } = opts;
  const byId = new Map(opts.shown.map((s) => [s.id, s]));
  const shown = new Set(byId.keys());
  const result: RunResult = { saved: [], rejected: [] };
  let cur: { block: NoteBlock; before: string; ui: string; plain: PlainItem[]; own: NoteSource[] } | null = null;

  const close = () => {
    if (!cur) return;
    const { block, before, plain, own } = cur;
    const written = cur.ui;
    cur = null;
    const range: [number, number] = own.length
      ? [Math.min(...own.map((s) => s.sentences[0])), Math.max(...own.map((s) => s.sentences[1]))]
      : opts.fallback;
    const ui = repairUi(written, shown, range);
    if (!ui) {
      result.rejected.push(`${block.id}: empty`);
      return events.drop(block.id);
    }
    const lines = plain.filter((p) => typeof p === "string" || !p.s || (shown.has(p.s[0]) && shown.has(p.s[1]) && p.s[0] <= p.s[1]));
    const done: NoteBlock = {
      ...block,
      ui: before ? `${before}\n${ui}` : ui,
      plain: [...block.plain, ...(lines.length ? lines : [{ text: uiText(ui) || block.title, s: range }])],
      sources: block.sources.length ? block.sources : timed([{ sentences: range, kind: "main" }], byId),
    };
    const errs = validateBlock(done);
    if (errs.length) {
      result.rejected.push(`${block.id}: ${errs.join("; ")}`);
      return events.drop(block.id);
    }
    keeper.save(done);
    result.saved.push(done);
  };

  const parser = new NoteParser({
    directive: (d) => {
      close();
      if (d.op === "wait") return keeper.wait?.();
      if (d.op === "section") return keeper.section(d.title);
      const own = mergeSources(knownSources(d.sources, shown));
      const start = keeper.begin({ ...d, sources: timed(own, byId) });
      if (!start) return;
      const { block, sectionTitle } = start;
      const before = d.op === "more" ? (block.ui ?? "") : "";
      cur = { block, before, ui: "", plain: [], own };
      events.open(
        { id: block.id, sectionId: block.section, sectionTitle, title: block.title, topic: block.topic, sources: block.sources, before: before.length ? before.length + 1 : 0 },
        before ? `${before}\n` : ""
      );
    },
    text: (delta) => {
      if (!cur) return;
      cur.ui += delta;
      events.text(cur.block.id, delta);
    },
    plain: (line) => void cur?.plain.push(line),
  });

  try {
    let answered = false;
    await opts.model(opts.system, opts.prompt, (delta) => {
      if (!answered) (answered = true), opts.answering?.();
      parser.push(delta);
    });
    parser.end();
  } finally {
    // A connection lost half way still leaves a readable block: unfinished tags close by themselves.
    close();
  }
  return result;
}
