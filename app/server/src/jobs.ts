import path from "node:path";
import { dropCheckpoint, runFullRewriteAgent } from "./agents/rewrite-agent.js";
import { transcribeMedia } from "./asr.js";
import { getRequestContext, runWithContext } from "./config.js";
import { broadcast, noteBroadcast, setWork } from "./hub.js";
import { readSettings } from "./settings.js";
import { readMeta, readNote, readTranscript, scopeKey, talkDir, updateMeta, writeNote, writeTranscript } from "./store.js";
import { TalkNotes } from "./talk-notes.js";
import type { TalkMeta, TranscriptSentence } from "./types.js";

const active = new Map<string, string | null>();
export const isBusy = (talkId: string) => active.has(scopeKey(talkId));
export const activeJobCount = () => active.size;
export function activeJobWorkspaces(): Set<string> {
  const out = new Set<string>();
  for (const ws of active.values()) if (ws) out.add(ws);
  return out;
}

/** Rewrites that can be stopped, because the note from before is still there. */
const stops = new Map<string, AbortController>();
/** Stops writing the final note and goes back to the note from before. */
export function stopRewrite(talkId: string): boolean {
  const stop = stops.get(scopeKey(talkId));
  stop?.abort();
  return Boolean(stop);
}

/** The live note points at sentences by number, and filling a gap shifts the numbers. */
function renumberLiveNote(talkId: string, ids: Map<number, number>): void {
  const note = readNote(talkId, "live");
  if (!note || [...ids].every(([a, b]) => a === b)) return;
  const at = (n: number) => ids.get(n) ?? n;
  const remap = (x: string, y?: string) => (y === undefined ? `${at(+x)}` : `${at(+x)}-${at(+y)}`);
  for (const b of note.blocks) {
    b.html = b.html?.replace(/data-s="(\d+)-(\d+)"/g, (_, x, y) => `data-s="${at(+x)}-${at(+y)}"`);
    b.ui = b.ui
      ?.replace(/\bs\s*=\s*(["'])(\d+)(?:-(\d+))?\1/g, (_, q, x, y) => `s=${q}${remap(x, y)}${q}`)
      .replace(/\bs\s*:\s*(["'])(\d+)(?:-(\d+))?\1/g, (_, q, x, y) => `s: ${q}${remap(x, y)}${q}`);
    for (const s of b.sources) s.sentences = [at(s.sentences[0]), at(s.sentences[1])];
    for (const p of b.plain) if (typeof p !== "string" && p.s) p.s = [at(p.s[0]), at(p.s[1])];
  }
  writeNote(talkId, note);
}

/** Puts sentences heard later into the middle of the transcript. */
function insert(talkId: string, gap: [number, number], heard: Omit<TranscriptSentence, "id">[]): void {
  const old = readTranscript(talkId);
  const mid = (s: { startMs: number; endMs: number }) => (s.startMs + s.endMs) / 2;
  const added = heard.filter((s) => mid(s) > gap[0] && mid(s) < gap[1]);
  // At the edges of a gap both versions may hold the same words: keep the newly heard one.
  const over = (s: TranscriptSentence) => added.find((h) => mid(s) > h.startMs - 300 && mid(s) < h.endMs + 300);
  const all = [...old.filter((s) => !over(s)), ...added].sort((a, b) => a.startMs - b.startMs);
  const newId = new Map(all.map((s, i) => [s, i + 1]));
  renumberLiveNote(talkId, new Map(old.map((s) => [s.id, newId.get(over(s) ?? s)!])));
  const sentences = all.map((s, i) => ({ ...s, id: i + 1 }));
  writeTranscript(talkId, sentences);
  // Numbers and note go out together: a note next to the wrong numbers would point at the wrong sound.
  broadcast(talkId, { type: "transcript", sentences, liveNote: readNote(talkId, "live") });
}

/**
 * Transcribes what nobody has heard yet, from the start of the talk to its end. A new import is one gap
 * as long as the file; its words then take the same way as the words of a recording.
 */
async function hearGaps(talkId: string, step: (p: TalkMeta["progress"]) => void): Promise<void> {
  const meta = readMeta(talkId)!;
  const file = path.join(talkDir(talkId), meta.mediaFile);
  const total = meta.durationMs;
  const gaps = [...(meta.gaps ?? [[0, null]])].sort((a, b) => a[0] - b[0]).map(([a, b]) => [a, Math.min(b ?? total, total)] as [number, number]);
  while (gaps.length) {
    const [from, to] = gaps[0];
    const atEnd = from >= (readTranscript(talkId).at(-1)?.endMs ?? 0) - 1;
    const notes = atEnd ? new TalkNotes(talkId) : null;
    const middle: Omit<TranscriptSentence, "id">[] = [];
    try {
      await transcribeMedia(file, talkDir(talkId), { from, to }, (heard, heardTo) => {
        if (notes) {
          heard.forEach((s) => notes.hear(s));
          // If this stops half way, the next try goes on from here.
          gaps[0] = [heardTo, to];
          updateMeta(talkId, { gaps: [...gaps] });
        } else middle.push(...heard);
        step({ step: "asr", done: heardTo, total });
      }, (hear) => setWork(talkId, { hear }));
    } finally {
      setWork(talkId, { hear: undefined });
      await notes?.close();
    }
    if (!notes) insert(talkId, [from, to], middle);
    gaps.shift();
    updateMeta(talkId, { gaps: gaps.length ? [...gaps] : undefined });
  }
}

/**
 * Everything after the sound is on disk: hear what is still missing, then write the final note.
 * Safe to call again after a failure; finished parts are reused.
 */
export async function finishTalk(talkId: string, opts: { rewrite?: boolean; model?: string } = {}): Promise<void> {
  const ctx = getRequestContext();
  const key = scopeKey(talkId);
  if (active.has(key)) return;
  active.set(key, ctx.workspaceId);
  return runWithContext(ctx, async () => {
    const rewrite = opts.rewrite ?? readSettings().autoFinal;
    const step = (p: TalkMeta["progress"]) => broadcast(talkId, { type: "talk", talk: updateMeta(talkId, { progress: p }) });
    try {
      const meta = readMeta(talkId)!;
      if (!readTranscript(talkId).length || meta.gaps?.length) {
        updateMeta(talkId, { status: "transcribing", errorMessage: undefined });
        step({ step: "asr", done: 0, total: meta.durationMs });
        await hearGaps(talkId, step);
      }
      const sentences = readTranscript(talkId);
      if (sentences.length === 0) throw new Error("no-speech");
      if (rewrite) {
        const stop = new AbortController();
        const back = readNote(talkId, "final") ?? readNote(talkId, "live");
        if (back?.blocks.length) stops.set(key, stop);
        updateMeta(talkId, { status: "generating", errorMessage: undefined });
        step({ step: "plan" });
        await runFullRewriteAgent(talkId, sentences, opts.model, {
          ...noteBroadcast(talkId),
          step: (done, total) => step({ step: "sections", done, total }),
          planning: (state) => setWork(talkId, { planning: state !== null, agent: state ?? undefined }),
        }, undefined, stop.signal);
      } else {
        updateMeta(talkId, { status: "ready", progress: undefined });
      }
    } catch (err: any) {
      if (stops.get(key)?.signal.aborted) {
        dropCheckpoint(talkId);
        updateMeta(talkId, { status: "ready", errorMessage: undefined, progress: undefined });
      } else updateMeta(talkId, { status: "error", errorMessage: err?.message || String(err), progress: undefined });
    } finally {
      active.delete(key);
      stops.delete(key);
      setWork(talkId, null);
      broadcast(talkId, { type: "finished" });
    }
  });
}
