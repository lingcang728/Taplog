import { WebSocket } from "ws";
import type { WriterEvents } from "./agents/note-writer.js";
import { scopeKey } from "./store.js";
import type { NoteDraft, NoteDocument, Work } from "./types.js";

/** Blocks being written right now, per talk. */
const drafts = new Map<string, Map<string, { draft: NoteDraft; text: string }>>();

/** What each talk is waiting for, and since when. */
const works = new Map<string, { work: Work; at: number }>();

/** Open pages per talk. Recording and note pages listen to the same messages. */
const sockets = new Map<string, Set<WebSocket>>();

export function join(talkId: string, ws: WebSocket): void {
  const key = scopeKey(talkId);
  if (!sockets.has(key)) sockets.set(key, new Set());
  sockets.get(key)!.add(ws);
  ws.on("close", () => sockets.get(key)?.delete(ws));
  // A page that opens half way through a block gets what is already written.
  for (const d of drafts.get(key)?.values() ?? []) ws.send(JSON.stringify({ type: "note_open", ...d }));
  const w = works.get(key);
  if (w) ws.send(JSON.stringify({ type: "work", work: w.work, ms: Date.now() - w.at }));
}

export function broadcast(talkId: string, msg: Record<string, unknown>): void {
  const key = scopeKey(talkId);
  const payload = JSON.stringify(msg);
  for (const ws of sockets.get(key) ?? []) if (ws.readyState === WebSocket.OPEN) ws.send(payload);
}

/** Tells every open page what the talk is waiting for. Null when the work is over. */
export function setWork(talkId: string, change: Work | null): void {
  const key = scopeKey(talkId);
  const now = works.get(key)?.work ?? {};
  const work = change ? { ...now, ...change } : {};
  if (JSON.stringify(work) === JSON.stringify(now)) return;
  if (change) works.set(key, { work, at: Date.now() });
  else works.delete(key);
  broadcast(talkId, { type: "work", work, ms: 0 });
}

/** Shows a note on every open page while it is written. The same messages for a recording, an import and
 * the final note, so the page has one way to draw them. */
export function noteBroadcast(talkId: string): WriterEvents & { note: (note: NoteDocument) => void } {
  const key = scopeKey(talkId);
  if (!drafts.has(key)) drafts.set(key, new Map());
  const mine = drafts.get(key)!;
  return {
    open: (draft, text) => {
      mine.set(draft.id, { draft, text });
      broadcast(talkId, { type: "note_open", draft, text });
    },
    text: (id, text) => {
      const d = mine.get(id);
      if (d) d.text += text;
      broadcast(talkId, { type: "note_text", id, text });
    },
    drop: (id) => {
      mine.delete(id);
      broadcast(talkId, { type: "note_drop", id });
    },
    saved: (note, id) => {
      mine.delete(id);
      broadcast(talkId, { type: "note", note, done: id });
    },
    note: (note) => broadcast(talkId, { type: "note", note }),
    status: (status) => {
      setWork(talkId, { agent: status === "idle" ? undefined : status === "error" ? "retry" : status });
      // A single failure is tried again quietly; the recording page warns when it keeps failing.
      if (status === "idle" || status === "error") broadcast(talkId, { type: "notes_status", status });
    },
  };
}
