import fs from "node:fs";
import path from "node:path";
import type { WebSocket } from "ws";
import { LiveNotesController } from "./agents/live-notes-agent.js";
import { probeMedia, RealtimeAsrSession, remuxMediaSeekable } from "./asr.js";
import { broadcast, join } from "./hub.js";
import { finishTalk } from "./jobs.js";
import type { TranscriptSentence } from "./types.js";
import { appendLog, appendSentence, ensureTalkDir, listTalks, readMeta, readNote, readTranscript, talkDir, updateMeta } from "./store.js";

/**
 * One recording. It outlives the browser's socket, so a short disconnection loses nothing.
 *
 * Frames from the browser: 1 byte kind (1 = 16 kHz PCM, 2 = WebM), 4 bytes sequence number, data.
 * The browser keeps every frame until it is acknowledged and sends the rest again after a reconnect.
 */
const GRACE_MS = 10 * 60_000;
const sessions = new Map<string, LiveSession>();

interface Saved {
  pcm: number;
  media: number;
  pcmBytes: number;
  mediaBytes: number;
}

export class LiveSession {
  private dir: string;
  private raw: string;
  private statePath: string;
  private s: Saved = { pcm: 0, media: 0, pcmBytes: 0, mediaBytes: 0 };
  private fd: number;
  private asr: RealtimeAsrSession;
  private notes: LiveNotesController;
  private sentences;
  private stopping = false;
  private socket: WebSocket | null = null;
  private grace: NodeJS.Timeout | null = null;
  private asrStatus: Record<string, unknown> = { type: "asr_status", status: "connecting" };
  private lastSave = 0;
  private speaking: { text: string; startMs: number } | null = null;

  private constructor(private talkId: string) {
    this.dir = ensureTalkDir(talkId);
    this.raw = path.join(this.dir, "_raw.webm");
    this.statePath = path.join(this.dir, "_live.json");
    if (fs.existsSync(this.statePath)) this.s = JSON.parse(fs.readFileSync(this.statePath, "utf8"));
    // Drop bytes written after the last saved position: the browser will send them again.
    this.fd = fs.openSync(this.raw, fs.existsSync(this.raw) ? "r+" : "w+");
    // On Windows a file opened in append mode ("a") cannot be truncated (EPERM), so open for
    // random access and keep writes positioned at our saved length in frame().
    const keepBytes = Math.min(this.s.mediaBytes, fs.fstatSync(this.fd).size);
    fs.ftruncateSync(this.fd, keepBytes);
    this.s.mediaBytes = keepBytes;

    this.sentences = readTranscript(talkId);
    // Coming back after a restart: what was said but not yet written down is transcribed again at the end.
    const heardTo = this.sentences.at(-1)?.endMs ?? 0;
    const resumedAt = this.s.pcmBytes / 32;
    if (resumedAt - heardTo > 1000) updateMeta(talkId, { gaps: [...(readMeta(talkId)?.gaps ?? []), [heardTo, resumedAt]] });
    this.notes = new LiveNotesController(talkId, readNote(talkId, "live"), {
      onBlockAdded: (note, block) => broadcast(talkId, { type: "note", note, added: block.id }),
      onBlockReplaced: (note, block) => broadcast(talkId, { type: "note", note, replaced: block.id }),
      onStream: (draft) => broadcast(talkId, { type: "note_stream", ...draft }),
      onStreamEnd: (id) => broadcast(talkId, id === undefined ? { type: "note_stream_end" } : { type: "note_stream_end", id }),
      onStatus: (status) => broadcast(talkId, { type: "notes_status", status }),
    });
    this.asr = new RealtimeAsrSession(
      {
        onInterim: (text, startMs) => {
          this.speaking = { text, startMs };
          broadcast(talkId, { type: "interim", text });
        },
        onFinal: (sentence) => {
          this.speaking = null;
          this.sentences.push(sentence);
          appendSentence(talkId, sentence);
          broadcast(talkId, { type: "sentence", sentence });
          if (this.notes.shouldTrigger(this.sentences)) this.notes.runRound(this.sentences).catch(() => {});
        },
        onStatus: (status, problem, detail) => {
          this.asrStatus = { type: "asr_status", status, problem };
          broadcast(talkId, this.asrStatus);
          if (problem) appendLog(talkId, { kind: "asr", detail: { status, problem, detail } });
        },
      },
      { sentences: this.sentences.length, offsetMs: this.s.pcmBytes / 32 }
    );
    this.asr.start();
  }

  static open(talkId: string): LiveSession {
    let s = sessions.get(talkId);
    if (!s) sessions.set(talkId, (s = new LiveSession(talkId)));
    return s;
  }
  static find = (talkId: string) => sessions.get(talkId);

  /** All finished sentences plus the one being spoken, so a question can be about right now. */
  heard(): TranscriptSentence[] {
    const now = this.speaking;
    if (!now) return this.sentences;
    return [...this.sentences, { id: this.sentences.length + 1, ...now, endMs: this.s.pcmBytes / 32 }];
  }

  attach(ws: WebSocket): void {
    if (this.grace) clearTimeout(this.grace);
    this.socket?.close();
    this.socket = ws;
    join(this.talkId, ws);
    ws.send(JSON.stringify({ type: "hello", pcm: this.s.pcm, media: this.s.media }));
    ws.send(JSON.stringify(this.asrStatus));
    ws.on("message", (data, isBinary) => {
      if (isBinary) return this.frame(data as Buffer);
      if (JSON.parse(data.toString()).type === "stop") this.stop();
    });
    ws.on("close", () => {
      if (this.socket !== ws || this.stopping) return;
      this.socket = null;
      this.grace = setTimeout(() => this.stop(), GRACE_MS);
    });
  }

  private frame(buf: Buffer): void {
    if (this.stopping || buf.length < 6) return;
    const kind = buf[0];
    const seq = buf.readUInt32BE(1);
    const data = buf.subarray(5);
    if (kind === 1) {
      if (seq !== this.s.pcm + 1) return;
      this.s.pcm = seq;
      this.s.pcmBytes += data.length;
      this.asr.push(Buffer.from(data));
    } else if (kind === 2) {
      if (seq !== this.s.media + 1) return;
      try {
        fs.writeSync(this.fd, data, 0, data.length, this.s.mediaBytes);
      } catch (err: any) {
        appendLog(this.talkId, { kind: "system", detail: { writeError: err?.message } });
        broadcast(this.talkId, { type: "fatal", reason: "disk" });
        return;
      }
      this.s.media = seq;
      this.s.mediaBytes += data.length;
    }
    if (kind === 2 || Date.now() - this.lastSave > 2000) this.save();
  }

  private save(): void {
    this.lastSave = Date.now();
    try {
      fs.writeFileSync(this.statePath, JSON.stringify(this.s));
      broadcast(this.talkId, { type: "ack", pcm: this.s.pcm, media: this.s.media });
    } catch {
      broadcast(this.talkId, { type: "fatal", reason: "disk" });
    }
  }

  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    if (this.grace) clearTimeout(this.grace);
    const durationMs = Math.round(this.s.pcmBytes / 32);
    updateMeta(this.talkId, { status: "generating", durationMs });
    broadcast(this.talkId, { type: "stopped" });
    const gap = await this.asr.stop();
    fs.closeSync(this.fd);
    if (gap !== null && durationMs - gap >= 1000) updateMeta(this.talkId, { gaps: [...(readMeta(this.talkId)?.gaps ?? []), [gap, null]] });
    await keepMedia(this.talkId);
    await this.notes.waitForIdle();
    sessions.delete(this.talkId);
    await finishTalk(this.talkId);
  }
}

/** Turns the raw recording into a file the player can jump around in. */
async function keepMedia(talkId: string): Promise<void> {
  const dir = talkDir(talkId);
  const raw = path.join(dir, "_raw.webm");
  const out = path.join(dir, readMeta(talkId)!.mediaFile);
  if (fs.existsSync(raw) && fs.statSync(raw).size > 0) {
    try {
      await remuxMediaSeekable(raw, out);
      fs.unlinkSync(raw);
    } catch {
      fs.renameSync(raw, out);
    }
  }
  fs.rmSync(path.join(dir, "_live.json"), { force: true });
  const probed = fs.existsSync(out) ? await probeMedia(out) : { durationMs: 0, hasVideo: false };
  const meta = readMeta(talkId)!;
  updateMeta(talkId, { durationMs: probed.durationMs || meta.durationMs, hasVideo: probed.hasVideo });
}

/** After a restart: finish recordings nobody came back to, and mark interrupted work so it can be retried. */
export function recover(): void {
  for (const t of listTalks()) {
    if (t.status === "generating" || t.status === "transcribing") {
      if (fs.existsSync(path.join(talkDir(t.id), "_raw.webm"))) updateMeta(t.id, { status: "recording" });
      else updateMeta(t.id, { status: "error", errorMessage: "interrupted" });
    }
  }
  setTimeout(() => {
    for (const t of listTalks()) if (t.status === "recording" && !sessions.has(t.id)) LiveSession.open(t.id).stop();
  }, 90_000);
}
