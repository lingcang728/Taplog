import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DATA_DIR, getRequestContext, SAMPLES_DIR } from "./config.js";
import type {
  LiveQuestion,
  LogEntry,
  NoteDocument,
  TalkMeta,
  TranscriptSentence,
} from "./types.js";

export class SampleReadOnlyError extends Error {
  readonly status = 403;
  readonly code = "SAMPLE_READONLY";
  constructor(message = "Preloaded sample talks are read-only") {
    super(message);
    this.name = "SampleReadOnlyError";
  }
}

function safeId(id: string, label: string): string {
  const safe = id.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) throw new Error(`Invalid ${label}`);
  return safe;
}

export function workspaceDir(workspaceId: string): string {
  return path.join(DATA_DIR, "workspaces", safeId(workspaceId, "workspaceId"));
}

/** True when in cloud mode and `talkId` refers to a preloaded read-only sample. */
export function isSampleTalk(talkId: string): boolean {
  const { workspaceId } = getRequestContext();
  if (!workspaceId) return false;
  const safe = talkId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!safe) return false;
  return fs.existsSync(path.join(SAMPLES_DIR, safe, "meta.json"));
}

/** Unique runtime map key isolating per-workspace talks and shared samples. */
export function scopeKey(talkId: string): string {
  const { workspaceId } = getRequestContext();
  if (!workspaceId) return talkId;
  return isSampleTalk(talkId) ? `sample:${talkId}` : `${workspaceId}:${talkId}`;
}

export function talkDir(talkId: string): string {
  const safe = safeId(talkId, "talkId");
  const { workspaceId } = getRequestContext();
  if (!workspaceId) return path.join(DATA_DIR, safe);
  if (fs.existsSync(path.join(SAMPLES_DIR, safe, "meta.json"))) {
    return path.join(SAMPLES_DIR, safe);
  }
  return path.join(workspaceDir(workspaceId), safe);
}

export function createTalkId(): string {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(
    d.getDate()
  ).padStart(2, "0")}-${String(d.getHours()).padStart(2, "0")}${String(
    d.getMinutes()
  ).padStart(2, "0")}`;
  return `t-${stamp}-${crypto.randomBytes(2).toString("hex")}`;
}

export function ensureTalkDir(talkId: string): string {
  if (isSampleTalk(talkId)) throw new SampleReadOnlyError();
  const dir = talkDir(talkId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readMetaAt(dir: string, sample: boolean): TalkMeta | null {
  const p = path.join(dir, "meta.json");
  if (!fs.existsSync(p)) return null;
  try {
    const meta = JSON.parse(fs.readFileSync(p, "utf8")) as TalkMeta;
    return sample ? { ...meta, isSample: true, readonly: true } : meta;
  } catch {
    return null;
  }
}

function scanTalksDir(baseDir: string, sample: boolean, skip?: Set<string>): TalkMeta[] {
  if (!fs.existsSync(baseDir)) return [];
  const entries = fs.readdirSync(baseDir, { withFileTypes: true });
  const talks: TalkMeta[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || skip?.has(e.name)) continue;
    const meta = readMetaAt(path.join(baseDir, e.name), sample);
    if (meta) talks.push(meta);
  }
  return talks.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listTalks(): TalkMeta[] {
  const { workspaceId } = getRequestContext();
  if (!workspaceId) {
    return scanTalksDir(DATA_DIR, false, new Set(["workspaces", "real-test"]));
  }
  const own = scanTalksDir(workspaceDir(workspaceId), false);
  const samples = scanTalksDir(SAMPLES_DIR, true);
  const sampleIds = new Set(samples.map((s) => s.id));
  return [...own.filter((t) => !sampleIds.has(t.id)), ...samples];
}

export function listAllWorkspaceTalks(): { workspaceId: string; talk: TalkMeta }[] {
  const root = path.join(DATA_DIR, "workspaces");
  if (!fs.existsSync(root)) return [];
  const out: { workspaceId: string; talk: TalkMeta }[] = [];
  for (const ws of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ws.isDirectory()) continue;
    for (const talk of scanTalksDir(path.join(root, ws.name), false)) {
      out.push({ workspaceId: ws.name, talk });
    }
  }
  return out;
}

/** Removes idle anonymous visitor workspaces older than `ttlHours`. Never touches SAMPLES_DIR. */
export function pruneExpiredWorkspaces(ttlHours: number, activeWorkspaces = new Set<string>()): number {
  const root = path.join(DATA_DIR, "workspaces");
  if (!fs.existsSync(root)) return 0;
  const cutoff = Date.now() - ttlHours * 60 * 60 * 1000;
  let removed = 0;
  for (const ws of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ws.isDirectory() || !ws.name.startsWith("ws_") || activeWorkspaces.has(ws.name)) continue;
    const dir = path.join(root, ws.name);
    try {
      const mtime = fs.statSync(dir).mtimeMs;
      if (mtime < cutoff) {
        fs.rmSync(dir, { recursive: true, force: true });
        removed++;
      }
    } catch {
      // Ignore concurrent deletion.
    }
  }
  return removed;
}

export function readMeta(talkId: string): TalkMeta | null {
  return readMetaAt(talkDir(talkId), isSampleTalk(talkId));
}

export function writeMeta(meta: TalkMeta): void {
  const dir = ensureTalkDir(meta.id);
  const { isSample: _s, readonly: _r, ...cleanMeta } = meta;
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(cleanMeta, null, 2), "utf8");
}

export function updateMeta(talkId: string, patch: Partial<TalkMeta>): TalkMeta {
  if (isSampleTalk(talkId)) throw new SampleReadOnlyError();
  const cur = readMeta(talkId);
  if (!cur) throw new Error(`Talk ${talkId} not found`);
  const next = { ...cur, ...patch };
  writeMeta(next);
  return next;
}

export function deleteTalk(talkId: string): boolean {
  if (isSampleTalk(talkId)) throw new SampleReadOnlyError();
  const dir = talkDir(talkId);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export function readTranscript(talkId: string): TranscriptSentence[] {
  const p = path.join(talkDir(talkId), "transcript.jsonl");
  if (!fs.existsSync(p)) return [];
  const raw = fs.readFileSync(p, "utf8").trim();
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line) as TranscriptSentence);
}

export function writeTranscript(talkId: string, sentences: TranscriptSentence[]): void {
  const dir = ensureTalkDir(talkId);
  const content = sentences.map((s) => JSON.stringify(s)).join("\n") + (sentences.length ? "\n" : "");
  fs.writeFileSync(path.join(dir, "transcript.jsonl"), content, "utf8");
}

export function appendSentence(talkId: string, sentence: TranscriptSentence): void {
  const dir = ensureTalkDir(talkId);
  fs.appendFileSync(
    path.join(dir, "transcript.jsonl"),
    JSON.stringify(sentence) + "\n",
    "utf8"
  );
}

export function readNote(
  talkId: string,
  version: "live" | "final" | "frozen"
): NoteDocument | null {
  const p = path.join(talkDir(talkId), `note.${version}.json`);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as NoteDocument;
  } catch {
    return null;
  }
}

export function writeNote(talkId: string, note: NoteDocument): void {
  const dir = ensureTalkDir(talkId);
  fs.writeFileSync(
    path.join(dir, `note.${note.version}.json`),
    JSON.stringify(note, null, 2),
    "utf8"
  );
  const meta = readMeta(talkId);
  if (meta) {
    const patch: Partial<TalkMeta> = {};
    if (note.version === "live") patch.hasLiveNote = true;
    if (note.version === "final") patch.hasFinalNote = true;
    if (note.version === "frozen") patch.hasFrozenNote = true;
    writeMeta({ ...meta, ...patch });
  }
}

const previousPath = (talkId: string) => path.join(talkDir(talkId), "note.previous.json");

/** Keeps the finished note before a new one takes its place, so that "write again" can be undone. */
export function keepPrevious(talkId: string): void {
  if (isSampleTalk(talkId)) throw new SampleReadOnlyError();
  const old = readNote(talkId, "final");
  if (!old) return;
  fs.writeFileSync(previousPath(talkId), JSON.stringify(old, null, 2), "utf8");
  updateMeta(talkId, { hasPreviousNote: true });
}

/** Swaps the finished note with the one before it. Doing it twice changes nothing. */
export function swapPrevious(talkId: string): boolean {
  if (isSampleTalk(talkId)) throw new SampleReadOnlyError();
  const now = readNote(talkId, "final");
  if (!now || !fs.existsSync(previousPath(talkId))) return false;
  const old = JSON.parse(fs.readFileSync(previousPath(talkId), "utf8")) as NoteDocument;
  writeNote(talkId, old);
  fs.writeFileSync(previousPath(talkId), JSON.stringify(now, null, 2), "utf8");
  if (old.title && !readMeta(talkId)?.titleByUser) updateMeta(talkId, { title: old.title });
  return true;
}

export function resolveNoteTimestamps(
  note: NoteDocument,
  sentences: TranscriptSentence[]
): NoteDocument {
  const byId = new Map(sentences.map((s) => [s.id, s]));
  return {
    ...note,
    blocks: note.blocks.map((b) => ({
      ...b,
      sources: b.sources.map((src) => {
        const sObj = byId.get(src.sentences[0]);
        const eObj = byId.get(src.sentences[1]);
        return {
          ...src,
          startMs: sObj ? sObj.startMs : src.startMs ?? 0,
          endMs: eObj ? eObj.endMs : sObj ? sObj.endMs : src.endMs ?? 0,
        };
      }),
    })),
  };
}

export function readQuestions(talkId: string): LiveQuestion[] {
  const p = path.join(talkDir(talkId), "questions.json");
  if (!fs.existsSync(p)) return [];
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as LiveQuestion[];
  } catch {
    return [];
  }
}

export function appendQuestion(talkId: string, q: LiveQuestion): LiveQuestion[] {
  const dir = ensureTalkDir(talkId);
  const list = readQuestions(talkId);
  list.push(q);
  fs.writeFileSync(path.join(dir, "questions.json"), JSON.stringify(list, null, 2), "utf8");
  return list;
}

export function appendLog(talkId: string, entry: Omit<LogEntry, "ts">): void {
  if (isSampleTalk(talkId)) return;
  const dir = ensureTalkDir(talkId);
  const full: LogEntry = { ts: new Date().toISOString(), ...entry };
  fs.appendFileSync(path.join(dir, "log.jsonl"), JSON.stringify(full) + "\n", "utf8");
}

export function fmtMs(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
