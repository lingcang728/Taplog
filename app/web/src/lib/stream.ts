import type { NoteDraft } from "../types";

/** A block that is being written. A block waiting its turn is `queued`: it is not shown yet. */
export interface StreamItem {
  draft: NoteDraft;
  queued: boolean;
}

interface Entry {
  draft: NoteDraft;
  text: string;
  /** How much of the text is on the page. */
  pos: number;
  /** The server has saved the block; what is left only has to be shown. */
  done: boolean;
}

/** Characters per second at least, and the part of a backlog that is worked off per second. The model
 * sends its words in bursts; this turns them into an even hand that is never far behind. */
const MIN_RATE = 110;
const CATCH_UP = 3.2;
/** What it costs to put a tag down, in characters: a shape takes a moment, as if drawn. */
const TAG_COST = 7;

/** The end of a tag that starts at `from`, or -1 while it is still being written. */
function tagEnd(s: string, from: number): number {
  let depth = 0;
  let quote = "";
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === ">" && depth <= 0) return i + 1;
  }
  return -1;
}

/**
 * Moves on by about `budget` characters. Markup is never shown half written, so the pen jumps over a tag
 * in one go. A long tag (a table, a piece of code) goes line by line, and its rows appear one by one.
 */
export function advance(text: string, pos: number, budget: number): { pos: number; left: number } {
  while (budget > 0 && pos < text.length) {
    const c = text[pos];
    const next = text[pos + 1];
    if (c === "<" && (next === undefined || next === "/" || /[A-Z]/.test(next))) {
      let end = tagEnd(text, pos);
      if (end < 0 || end - pos > 200) {
        const line = text.indexOf("\n", pos);
        end = line >= 0 && (end < 0 || line + 1 < end) ? line + 1 : end;
      }
      if (end < 0) break;
      pos = end;
      budget -= TAG_COST;
      // The rest of a long tag: whole lines, until a line starts with a new tag or the tag is closed.
      continue;
    }
    if ((c === "{" && next === "{") || (c === "$" && next === "{")) {
      const end = text.indexOf(c === "$" ? "}" : "}}", pos + 2);
      if (end < 0) break;
      pos = end + (c === "$" ? 1 : 2);
      budget -= 1;
      continue;
    }
    // Lines inside a tag that is still open (attributes, table rows) carry quotes and braces, not prose.
    const lineStart = text.lastIndexOf("\n", pos - 1) + 1;
    if (pos === lineStart && /^\s*(?:[{}\]"')]|[a-zA-Z]+=)/.test(text.slice(pos, pos + 40))) {
      const line = text.indexOf("\n", pos);
      if (line < 0) break;
      pos = line + 1;
      budget -= TAG_COST;
      continue;
    }
    budget -= c === "\n" || c === " " ? 0.2 : c > "\u2e80" ? 2.4 : 1;
    pos++;
  }
  return { pos, left: Math.max(0, budget) };
}

export interface Clock {
  now: () => number;
  /** Calls back on the next frame. */
  frame: (f: () => void) => void;
  /** True when nothing should be animated: a hidden page, or reduced motion. */
  still: () => boolean;
}

const browser: Clock = {
  now: () => performance.now(),
  frame: (f) => void (document.hidden ? setTimeout(f, 200) : requestAnimationFrame(f)),
  still: () => document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches,
};

/**
 * The note as it is being written, outside React, so that a new word redraws one block and nothing else.
 * Blocks are shown strictly in the order they were opened: the next one starts when the one before it is
 * complete on the page.
 */
export class NoteStream {
  private queue: Entry[] = [];
  private list: StreamItem[] = [];
  private onList = new Set<() => void>();
  private onText = new Map<string, Set<() => void>>();
  private running = false;
  private last = 0;

  constructor(private clock: Clock = browser) {}

  open(draft: NoteDraft, text = ""): void {
    const entry: Entry = { draft, text, pos: text.length, done: false };
    const at = this.queue.findIndex((e) => e.draft.id === draft.id);
    // The same block opened again before its first version was shown: only the new version counts.
    if (at >= 0) this.queue[at] = entry;
    else this.queue.push(entry);
    this.changed();
    this.tell(draft.id);
    this.run();
  }

  push(id: string, delta: string): void {
    const e = this.find(id);
    if (!e) return;
    e.text += delta;
    this.run();
  }

  /** The block is saved. It stays here until all of it is on the page. */
  commit(id: string): void {
    const e = this.find(id);
    if (!e) return;
    e.done = true;
    this.run();
  }

  drop(id: string): void {
    this.remove((e) => e.draft.id === id);
  }

  /** Everything has been written; show what is left at the usual pace. */
  finish(): void {
    this.queue.forEach((e) => (e.done = true));
    this.run();
  }

  reset(): void {
    this.remove(() => true);
  }

  /** What is on the page of a block that is being written; undefined when it is not. */
  text = (id: string): string | undefined => {
    const e = this.find(id);
    return e && e.text.slice(0, e.pos);
  };

  items = (): StreamItem[] => this.list;
  subscribe = (f: () => void) => (this.onList.add(f), () => void this.onList.delete(f));
  subscribeText = (id: string) => (f: () => void) => {
    if (!this.onText.has(id)) this.onText.set(id, new Set());
    this.onText.get(id)!.add(f);
    return () => void this.onText.get(id)?.delete(f);
  };

  private find = (id: string) => this.queue.findLast((e) => e.draft.id === id);

  private remove(which: (e: Entry) => boolean): void {
    const gone = this.queue.filter(which);
    if (!gone.length) return;
    this.queue = this.queue.filter((e) => !gone.includes(e));
    this.changed();
    gone.forEach((e) => this.tell(e.draft.id));
    this.run();
  }

  private changed(): void {
    this.list = this.queue.map((e, i) => ({ draft: e.draft, queued: i > 0 }));
    this.onList.forEach((f) => f());
  }
  private tell = (id: string) => this.onText.get(id)?.forEach((f) => f());

  private run(): void {
    if (this.running || !this.queue.length) return;
    this.running = true;
    this.last = this.clock.now();
    this.clock.frame(this.step);
  }

  private step = (): void => {
    this.running = false;
    const e = this.queue[0];
    if (!e) return;
    const t = this.clock.now();
    const dt = Math.min(0.1, (t - this.last) / 1000);
    const before = e.pos;
    if (this.clock.still()) e.pos = e.text.length;
    else {
      const backlog = this.queue.reduce((n, x) => n + x.text.length - x.pos, 0);
      const r = advance(e.text, e.pos, Math.max(MIN_RATE, backlog * CATCH_UP) * dt);
      e.pos = r.pos;
      // Nothing more will come, so a tag that never closes must not hold up the blocks behind it.
      if (e.done && r.left > 0) e.pos = e.text.length;
    }
    if (e.pos !== before) this.tell(e.draft.id);
    if (e.done && e.pos >= e.text.length) this.remove((x) => x === e);
    // Go on while there is something to show; the next word that arrives starts the pen again.
    if (this.queue[0] && (this.queue[0].pos < this.queue[0].text.length || this.queue[0].done) && !this.running) {
      this.running = true;
      this.last = t;
      this.clock.frame(this.step);
    }
  };
}
