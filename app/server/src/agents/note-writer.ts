import { activeLlmModelId, CONFIG } from "../config.js";
import { appendLog, fmtMs, writeNote } from "../store.js";
import { plainText, type NoteBlock, type NoteDocument, type TranscriptSentence } from "../types.js";
import { uiText } from "../validate.js";
import { type DraftEvents, mergeSources, modelWriter, noteSystemPrompt, peopleNow, runBlocks, type NoteKeeper, type TextModel } from "./note-run.js";

export interface WriterEvents extends DraftEvents {
  saved: (note: NoteDocument, id: string) => void;
  status: (status: "idle" | "asked" | "writing" | "checking" | "retry" | "error") => void;
}

/** New speech needed before the pen moves again. The first block comes sooner. */
const FIRST_MS = 6_000;
const STEP_MS = 14_000;
/** When the speaker stops, what is left is written after this long. */
const IDLE_MS = 7_000;
/** At most this much talk per request, so a fast import is cut into the same pieces as a recording. */
const PIECE_MS = 60_000;
/** After this much talk without anything worth noting, the model may let it go. */
const HOLD_MS = 60_000;

/** A block that says this much is full. A Chinese character counts as a word. */
const FULL_WORDS = 130;
const wordsIn = (text: string) => text.match(/[\u3400-\u9fff]|[\p{L}\p{N}']+/gu)?.length ?? 0;

export const fmtLines = (list: TranscriptSentence[]) =>
  list.map((s) => `[#${s.id} ${fmtMs(s.startMs)}-${fmtMs(s.endMs)}] ${s.text}`).join("\n");

/**
 * Writes the note while the words come in. One pen: a request starts only when the one before it is
 * done, and always with the earliest sentences that are not in the note yet.
 */
export class NoteWriter {
  private note: NoteDocument;
  private sentences: TranscriptSentence[] = [];
  /** Everything up to this sentence is in the note, or was left out on purpose. */
  private doneId = 0;
  /** Sentences the model asked to see more of before writing; no new request until later ones arrive. */
  private heldId = 0;
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private failures = 0;
  private closed = false;
  private model: TextModel;
  private modelName: string;

  constructor(private talkId: string, existing: NoteDocument | null, private events: WriterEvents, model?: TextModel) {
    this.modelName = activeLlmModelId(CONFIG.models.liveBlock).modelId;
    this.model = model ?? modelWriter(CONFIG.models.liveBlock, `live-${talkId}`);
    this.note = existing ?? { version: "live", model: this.modelName, generatedAt: new Date().toISOString(), sections: [], blocks: [] };
    for (const b of this.note.blocks) for (const s of b.sources) this.doneId = Math.max(this.doneId, s.sentences[1]);
  }

  /** Tells the writer about everything heard so far. */
  feed(sentences: TranscriptSentence[]): void {
    this.sentences = sentences;
    this.next();
  }

  /** No new requests; the block being written is finished first. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  private waiting = () => this.sentences.filter((s) => s.id > this.doneId);

  private next(idle = false): void {
    if (this.running || this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const list = this.waiting();
    const last = list.at(-1);
    if (!last || last.id <= this.heldId) return;
    const since = list.find((s) => s.id > this.heldId)!;
    const enough = last.endMs - since.startMs >= (this.note.blocks.length ? STEP_MS : FIRST_MS);
    if (!enough && !idle) {
      this.timer = setTimeout(() => this.next(true), IDLE_MS);
      return;
    }
    const piece = list.filter((s) => s.endMs - list[0].startMs <= Math.max(PIECE_MS, since.endMs - list[0].startMs));
    this.running = this.write(piece).finally(() => {
      this.running = null;
      this.next();
    });
  }

  private async write(piece: TranscriptSentence[]): Promise<void> {
    const t0 = Date.now();
    const first = piece[0];
    const last = piece.at(-1)!;
    const before = this.sentences.filter((s) => s.id <= this.doneId).slice(-30);
    const span = last.endMs - first.startMs;
    // An empty page helps nobody, so small talk at the start is noted as well.
    const mustWrite = span >= HOLD_MS || (!this.note.blocks.length && span >= 20_000);
    const tail = this.note.blocks.at(-1);
    // One glance per block: once it says enough, the next thought gets a block of its own.
    const open = tail && wordsIn(uiText(tail.ui ?? "", 2000)) < FULL_WORDS && this.doneId - tail.sources.at(-1)!.sentences[1] <= 3 ? tail : null;
    let waited = false;
    let sectionId = this.note.sections.at(-1)?.id;
    const fixed = new Set<string>();

    const keeper: NoteKeeper = {
      section: (title) => {
        const same = this.note.sections.find((s) => s.title === title);
        sectionId = same?.id ?? `s${maxNo(this.note.sections) + 1}`;
        if (!same) this.note.sections.push({ id: sectionId, title });
      },
      begin: (d) => {
        if (d.op === "fix") {
          const old = this.note.blocks.find((b) => b.id === d.id);
          if (!old || fixed.size) return null;
          fixed.add(old.id);
          const sources = d.sources.length ? d.sources : old.sources;
          return { block: { ...old, title: d.title, topic: d.topic ?? old.topic, sources, plain: [], rev: old.rev + 1, updatedReason: d.reason }, sectionTitle: this.titleOf(old.section) };
        }
        if (d.op === "more") {
          const old = this.note.blocks.at(-1);
          if (!old) return null;
          return { block: { ...old, sources: this.join(old, d.sources), rev: old.rev + 1 }, sectionTitle: this.titleOf(old.section) };
        }
        if (!sectionId) keeper.section(d.title);
        return {
          block: { id: `b${maxNo(this.note.blocks) + 1}`, section: sectionId!, title: d.title, topic: d.topic, sources: d.sources, plain: [], rev: 1 },
          sectionTitle: this.titleOf(sectionId!),
        };
      },
      save: (block) => {
        const at = this.note.blocks.findIndex((b) => b.id === block.id);
        const blocks = at < 0 ? [...this.note.blocks, block] : this.note.blocks.with(at, block);
        this.note = { ...this.note, blocks, generatedAt: new Date().toISOString() };
        writeNote(this.talkId, this.note);
        this.events.saved(this.note, block.id);
      },
      wait: () => void (waited = true),
    };

    const outline = this.note.sections
      .map((s) => `# ${s.title}\n${this.note.blocks.filter((b) => b.section === s.id).map((b) => `- ${b.id} ${b.title} (${b.sources.map((x) => x.sentences.join("-")).join(", ")}): ${b.plain.map(plainText).join(" / ")}`).join("\n")}`)
      .join("\n");
    const prompt = [
      `NOTE SO FAR:\n${outline || "(empty: start with @@section)"}`,
      open
        ? `LAST BLOCK, still open. If the new sentences carry on the same idea, continue it with @@more:\n${open.ui}`
        : "The last block is full. Do not use @@more; start a new @@block.",
      `HEARD BEFORE (already in the note, for context):\n${fmtLines(before) || "(start of the talk)"}`,
      peopleNow(this.note.blocks),
      `NEW SENTENCES:\n${fmtLines(piece)}`,
      mustWrite
        ? "Write now. Answer @@wait only if there is nothing but noise or greetings."
        : "If a thought has only just begun and cannot be drawn yet, answer with the single line @@wait. You will see these sentences again together with the next ones.",
    ].join("\n\n");

    this.events.status("asked");
    try {
      const r = await runBlocks({
        model: this.model,
        system: noteSystemPrompt("live-notes.md", this.sentences),
        prompt,
        shown: [...before, ...piece, ...this.sentences.filter((s) => s.id < (before[0]?.id ?? first.id))],
        fallback: [first.id, last.id],
        answering: () => this.events.status("writing"),
        keeper,
        events: this.events,
      });
      if (r.rejected.length && !r.saved.length) throw new Error(`Rejected ${r.rejected.join(" | ")}`);
      if (r.saved.length || mustWrite) this.doneId = last.id;
      else this.heldId = last.id;
      this.failures = 0;
      this.events.status("idle");
      appendLog(this.talkId, {
        kind: "live_note",
        model: this.modelName,
        durationMs: Date.now() - t0,
        detail: { sentences: [first.id, last.id], saved: r.saved.map((b) => b.id), rejected: r.rejected, waited },
      });
    } catch (err: any) {
      this.failures++;
      this.events.status(this.failures >= 2 ? "error" : "retry");
      appendLog(this.talkId, { kind: "live_note", model: this.modelName, durationMs: Date.now() - t0, detail: { error: err?.message || String(err), failures: this.failures } });
      // What was saved before the failure stays; only the rest is written again.
      for (const b of this.note.blocks) for (const s of b.sources) if (s.sentences[1] <= last.id) this.doneId = Math.max(this.doneId, s.sentences[1]);
      await this.pause(Math.min(20_000, 2500 * this.failures));
    }
  }

  private pause(ms: number): Promise<void> {
    return new Promise((done) => {
      const end = Date.now() + ms;
      const look = () => (this.closed || Date.now() >= end ? done() : setTimeout(look, 100));
      look();
    });
  }

  private titleOf = (id: string) => this.note.sections.find((s) => s.id === id)?.title ?? "";

  /** The old ranges and the new ones, joined where they touch, with their times. */
  private join(old: NoteBlock, more: NoteBlock["sources"]): NoteBlock["sources"] {
    const byId = new Map(this.sentences.map((s) => [s.id, s]));
    return mergeSources([...old.sources, ...more]).map((s) => ({ ...s, startMs: byId.get(s.sentences[0])?.startMs, endMs: byId.get(s.sentences[1])?.endMs }));
  }
}

/** The highest number used in ids such as b12. */
export const maxNo = (list: { id: string }[]) => Math.max(0, ...list.map((x) => Number(/\d+$/.exec(x.id)?.[0] ?? 0)));
