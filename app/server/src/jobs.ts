import path from "node:path";
import { LiveNotesController } from "./agents/live-notes-agent.js";
import { runFullRewriteAgent } from "./agents/rewrite-agent.js";
import type { TalkMeta, TranscriptSentence } from "./types.js";
import { transcribeMediaFile } from "./asr.js";
import { broadcast } from "./hub.js";
import { readMeta, readNote, readTranscript, talkDir, updateMeta, writeNote, writeTranscript } from "./store.js";

const active = new Set<string>();
export const isBusy = (talkId: string) => active.has(talkId);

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

/**
 * Everything after the sound is on disk: transcribe what is still missing, then write the final note.
 * Safe to call again after a failure; finished parts are reused.
 */
export async function finishTalk(talkId: string, opts: { rewrite?: boolean; model?: string } = {}): Promise<void> {
  if (active.has(talkId)) return;
  active.add(talkId);
  const progress = (pct: number) => broadcast(talkId, { type: "progress", pct });
  const step = (p: TalkMeta["progress"]) => broadcast(talkId, { type: "talk", talk: updateMeta(talkId, { progress: p }) });
  try {
    let meta = readMeta(talkId)!;
    let sentences = readTranscript(talkId);
    if (sentences.length === 0 || meta.gaps?.length) {
      meta = updateMeta(talkId, { status: "transcribing", errorMessage: undefined, progress: { step: "asr", done: 0, total: meta.durationMs } });
      broadcast(talkId, { type: "talk", talk: meta });
      const dir = talkDir(talkId);
      const fresh = sentences.length === 0;
      // A fresh import streams its transcript in while the live-note agent draws blocks from the
      // contiguous prefix, so the Intelligent UI grows during transcription instead of after it.
      let liveNotes: LiveNotesController | null = null;
      let latestStable: TranscriptSentence[] = [];
      let notesClosed = false;
      const workers = new Set<Promise<void>>();
      if (fresh && opts.rewrite !== false) {
        liveNotes = new LiveNotesController(talkId, readNote(talkId, "live"), {
          onBlockAdded: (note, block) => broadcast(talkId, { type: "note", note, added: block.id }),
          onBlockReplaced: (note, block) => broadcast(talkId, { type: "note", note, replaced: block.id }),
          onStream: (draft) => broadcast(talkId, { type: "note_stream", ...draft }),
          onStreamEnd: (id) => broadcast(talkId, id === undefined ? { type: "note_stream_end" } : { type: "note_stream_end", id }),
          onStatus: (status) => broadcast(talkId, { type: "notes_status", status }),
        });
      }
      const chunkMs = Math.min(240_000, Math.max(45_000, Math.round((meta.durationMs || 120_000) / 20)));
      const pumpNotes = () => {
        if (!liveNotes || notesClosed) return;
        while (workers.size < 2 && liveNotes.shouldTrigger(latestStable)) {
          const p = liveNotes
            .runRound(latestStable, false, chunkMs)
            .catch((err) => console.warn("[live-notes] round failed:", err?.message || err))
            .finally(() => {
              workers.delete(p);
              if (!notesClosed) pumpNotes();
            });
          workers.add(p);
        }
      };
      let heard: TranscriptSentence[];
      try {
        heard = await transcribeMediaFile(path.join(dir, meta.mediaFile), dir, (part, heardMs, totalMs, stable) => {
          // A new import has nothing else to show, so its words go to the page as they come.
          if (fresh) {
            writeTranscript(talkId, part);
            broadcast(talkId, { type: "transcript", sentences: part });
          }
          step({ step: "asr", done: heardMs, total: totalMs });
          if (liveNotes && stable) {
            latestStable = stable;
            pumpNotes();
          }
        });
      } finally {
        notesClosed = true;
        while (workers.size) await Promise.all([...workers]);
      }
      const mid = (s: { startMs: number; endMs: number }) => (s.startMs + s.endMs) / 2;
      const added = !sentences.length
        ? heard
        : heard.filter((s) => meta.gaps!.some(([a, b]) => mid(s) > a && mid(s) < (b ?? Infinity)));
      // At the edges of a gap both versions may hold the same words: keep the newly heard one.
      const over = (s: (typeof sentences)[0]) => added.find((h) => mid(s) > h.startMs - 300 && mid(s) < h.endMs + 300);
      const all = [...sentences.filter((s) => !over(s)), ...added].sort((a, b) => a.startMs - b.startMs);
      const newId = new Map(all.map((s, i) => [s, i + 1]));
      renumberLiveNote(talkId, new Map(sentences.map((s) => [s.id, newId.get(over(s) ?? s)!])));
      sentences = all.map((s, i) => ({ ...s, id: i + 1 }));
      writeTranscript(talkId, sentences);
      meta = updateMeta(talkId, { gaps: undefined });
      broadcast(talkId, { type: "transcript", sentences });
    }
    if (sentences.length === 0) throw new Error("no-speech");
    if (opts.rewrite !== false) {
      meta = updateMeta(talkId, { status: "generating", errorMessage: undefined, progress: { step: "plan" } });
      broadcast(talkId, { type: "talk", talk: meta });
      await runFullRewriteAgent(talkId, sentences, readNote(talkId, "live"), opts.model, {
        onProgress: (_stage, pct) => progress(pct),
        onStep: (done, total) => step({ step: "sections", done, total }),
        onDraft: (note) => broadcast(talkId, { type: "draft", note, talk: readMeta(talkId) }),
        onStream: (draft) => broadcast(talkId, { type: "note_stream", ...draft }),
        onStreamEnd: (id) => broadcast(talkId, id === undefined ? { type: "note_stream_end" } : { type: "note_stream_end", id }),
      });
    } else {
      updateMeta(talkId, { status: "ready", progress: undefined });
    }
  } catch (err: any) {
    updateMeta(talkId, { status: "error", errorMessage: err?.message || String(err), progress: undefined });
  } finally {
    active.delete(talkId);
    broadcast(talkId, { type: "finished" });
  }
}
