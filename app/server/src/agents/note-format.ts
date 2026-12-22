import type { NoteSource, SourceKind } from "../types.js";

/**
 * How the model writes a note: one plain text stream, top to bottom, the way a chat answer arrives.
 * Lines that start with `@@` say what comes next; everything after a header is that block's source.
 * The sentence numbers stand in the header, before the content, so a block is tied to its sound from
 * its first word on. The full contract for the model is prompts/note-format.md.
 */
export type Directive =
  | { op: "section"; title: string }
  | { op: "block"; title: string; topic?: string; sources: NoteSource[] }
  /** Goes on with the block written last. */
  | { op: "more"; sources: NoteSource[] }
  | { op: "fix"; id: string; title: string; topic?: string; sources: NoteSource[]; reason?: string }
  /** Nothing worth writing yet. */
  | { op: "wait" };

export interface PlainLine {
  text: string;
  s?: [number, number];
}

export interface FormatEvents {
  directive: (d: Directive) => void;
  text: (delta: string) => void;
  plain: (line: PlainLine) => void;
}

const RANGE = /#?(\d+)(?:\s*[-–—~]\s*#?(\d+))?(?:\s*(main|again|caveat|example)\b)?/gi;
const ONLY_RANGES = /^(?:[\s#\d,，;；\-–—~]|main|again|caveat|example)+$/i;

export function parseSources(field: string): NoteSource[] {
  return [...field.matchAll(RANGE)].map((m) => {
    const a = Number(m[1]);
    const b = Number(m[2] ?? m[1]);
    return { sentences: [Math.min(a, b), Math.max(a, b)], kind: (m[3]?.toLowerCase() as SourceKind) ?? "main" };
  });
}

/** Reads one `@@` line. Null when it is not a header we know. */
export function parseDirective(line: string): Directive | null {
  const m = /^@@\s*(section|block|more|fix|wait)\b[:：]?\s*(.*)$/i.exec(line.trim());
  if (!m) return null;
  const op = m[1].toLowerCase();
  const rest = m[2].trim();
  if (op === "wait") return { op };
  if (op === "section") return rest ? { op, title: rest } : null;
  if (op === "more") return { op, sources: parseSources(rest) };
  const fields = rest.split("|").map((f) => f.trim());
  const at = fields.findIndex((f, i) => i > 0 && /\d/.test(f) && ONLY_RANGES.test(f));
  const sources = at >= 0 ? parseSources(fields[at]) : [];
  const words = (at >= 0 ? fields.slice(0, at) : fields).filter(Boolean);
  if (op === "block") return words[0] ? { op, title: words[0], topic: words[1], sources } : null;
  const [id, title, topic] = words;
  return id && title ? { op: "fix", id, title, topic, sources, reason: fields.slice(at + 1).join(" ").trim() || undefined } : null;
}

function parsePlain(line: string): PlainLine | null {
  const m = /^[-*•]?\s*(?:\[\s*#?(\d+)(?:\s*[-–—~,，]\s*#?(\d+))?\s*\])?\s*(.*)$/.exec(line.trim());
  if (!m || !m[3]) return null;
  const a = Number(m[1]);
  return { text: m[3], ...(m[1] ? { s: [a, Number(m[2] ?? a)] as [number, number] } : {}) };
}

/** Feeds on the stream piece by piece. Block text is handed on at once; only a line that may still
 * turn out to be a header or a code fence is held back until it is clear what it is. */
export class NoteParser {
  private line = "";
  private sent = 0;
  private mode: "none" | "ui" | "plain" = "none";
  private started = false;
  private fence = false;

  constructor(private on: FormatEvents) {}

  push(delta: string): void {
    let from = 0;
    for (;;) {
      const nl = delta.indexOf("\n", from);
      this.line += delta.slice(from, nl < 0 ? undefined : nl);
      if (nl < 0) break;
      this.endLine(true);
      from = nl + 1;
    }
    if (this.mode !== "ui" || /^\s*(?:$|@|`)/.test(this.line)) return;
    this.emit(this.line.slice(this.sent));
    this.sent = this.line.length;
  }

  end(): void {
    if (this.line) this.endLine(false);
  }

  private emit(text: string): void {
    if (!text) return;
    this.started = true;
    this.on.text(text);
  }

  private endLine(newline: boolean): void {
    const line = this.line.replace(/\r$/, "");
    const rest = line.slice(this.sent);
    const fresh = this.sent === 0;
    this.line = "";
    this.sent = 0;
    if (fresh && /^\s*@@/.test(line)) {
      if (/^\s*@@\s*plain\b/i.test(line)) {
        if (this.mode === "ui") this.mode = "plain";
        return;
      }
      const d = parseDirective(line);
      if (!d) return;
      this.mode = d.op === "section" || d.op === "wait" ? "none" : "ui";
      this.started = false;
      this.fence = false;
      this.on.directive(d);
      return;
    }
    if (this.mode === "plain") {
      if (/^\s*```/.test(line)) return;
      const p = parsePlain(line);
      if (p) this.on.plain(p);
      return;
    }
    if (this.mode !== "ui") return;
    // The whole block wrapped in a code fence: drop the fence, keep what is inside.
    if (fresh && /^\s*```[\w-]*\s*$/.test(line) && (!this.started || this.fence)) {
      this.fence = !this.fence;
      return;
    }
    if (!this.started && !rest.trim()) return;
    this.emit(rest + (newline ? "\n" : ""));
  }
}
