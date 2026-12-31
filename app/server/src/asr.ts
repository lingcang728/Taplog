import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import WebSocket from "ws";
import { ApiKeyRequiredError, getActiveAsrConfig } from "./config.js";
import type { TranscriptSentence } from "./types.js";

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args);
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-400)}`));
    });
  });
}

export function probeMedia(filePath: string): Promise<{
  durationMs: number;
  hasVideo: boolean;
}> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration:stream=codec_type",
      "-of",
      "json",
      filePath,
    ]);
    let out = "";
    proc.stdout.on("data", (d) => (out += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) {
        try {
          const parsed = JSON.parse(out);
          const dur = Math.round(Number(parsed.format?.duration || 0) * 1000);
          const hasVideo = (parsed.streams || []).some(
            (s: { codec_type?: string }) => s.codec_type === "video"
          );
          resolve({ durationMs: Number.isFinite(dur) ? dur : 0, hasVideo });
          return;
        } catch {}
      }
      resolve({ durationMs: 0, hasVideo: false });
    });
  });
}

export async function remuxMediaSeekable(
  rawPath: string,
  outPath: string
): Promise<void> {
  await runFfmpeg(["-y", "-i", rawPath, "-c", "copy", outPath]);
}

export function parseSrtOrVtt(rawText: string): TranscriptSentence[] {
  const clean = rawText
    .replace(/^\uFEFF/, "")
    .replace(/^WEBVTT[^\n]*\n+/i, "");
  const blocks = clean.split(/\r?\n\r?\n+/);
  const out: TranscriptSentence[] = [];
  let id = 1;
  const parseTs = (s: string) => {
    const parts = s.trim().replace(",", ".").split(":");
    if (parts.length === 3) {
      return Math.round(
        (Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2])) * 1000
      );
    }
    if (parts.length === 2) {
      return Math.round((Number(parts[0]) * 60 + Number(parts[1])) * 1000);
    }
    return 0;
  };
  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const ti = lines.findIndex((l) => l.includes("-->"));
    if (ti === -1) continue;
    const [a, c] = lines[ti].split("-->");
    if (!a || !c) continue;
    const text = lines
      .slice(ti + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    out.push({
      id: id++,
      startMs: parseTs(a),
      endMs: parseTs(c.trim().split(/\s+/)[0]),
      text,
    });
  }
  return out;
}

interface HeardWord {
  begin_time: number;
  end_time: number;
  text: string;
  punctuation?: string;
  /** The service will not change this word any more. */
  fixed?: boolean;
}

interface HeardSentence {
  begin_time?: number;
  end_time?: number;
  text: string;
  words?: HeardWord[];
}

const lettersOf = (w: HeardWord) => w.text + (w.punctuation ?? "");

/** A part ends at a full stop, and at a comma once it is long. */
function endsPart(first: HeardWord, w: HeardWord): boolean {
  const long = w.end_time - first.begin_time;
  const mark = (w.punctuation || w.text).trim().slice(-1);
  return (/[.?!。？！；;]/.test(mark) && long > 1500) || (/[,，、]/.test(mark) && long > 7000);
}

/**
 * The service often returns 20 seconds as one sentence. Cut it at full stops, and at commas once a part
 * is long, so that a right-click lands close to the words.
 */
export function splitSentence(s: HeardSentence, offsetMs = 0): Omit<TranscriptSentence, "id">[] {
  const whole = { startMs: offsetMs + (s.begin_time ?? 0), endMs: offsetMs + (s.end_time ?? 0), text: s.text.trim() };
  if (!s.words?.length || whole.endMs - whole.startMs < 8000) return [whole];
  const parts: Omit<TranscriptSentence, "id">[] = [];
  let from = 0;
  s.words.forEach((w, i) => {
    const first = s.words![from];
    if (!endsPart(first, w) && i < s.words!.length - 1) return;
    const text = s.words!.slice(from, i + 1).map(lettersOf).join("").trim();
    if (text) parts.push({ startMs: offsetMs + first.begin_time, endMs: offsetMs + w.end_time, text });
    from = i + 1;
  });
  return parts.length ? parts : [whole];
}

/**
 * The service ends a sentence only at a pause, often after 30 seconds, and until then nothing could be
 * noted. But it marks each word as `fixed` about three seconds after it was spoken, and never changes
 * it again. This hands over every part of a running sentence as soon as all its words are fixed, so
 * that the note starts with what was said first.
 */
export class SentenceCutter {
  /** How much of the running sentence has been handed over, in characters. */
  private given = 0;

  /** `done` are parts that are finished now, `rest` is still being spoken. */
  take(s: HeardSentence, final: boolean): { done: Omit<TranscriptSentence, "id">[]; rest: Omit<TranscriptSentence, "id"> | null } {
    if (!s.words?.length) {
      const whole = { startMs: s.begin_time ?? 0, endMs: s.end_time ?? s.begin_time ?? 0, text: s.text.trim() };
      return final ? { done: splitSentence(s), rest: null } : { done: [], rest: whole };
    }
    let at = 0;
    const words = s.words.filter((w) => (at += lettersOf(w).length) > this.given);
    const text = (list: HeardWord[]) => list.map(lettersOf).join("").trim();
    if (final) {
      this.given = 0;
      if (!words.length) return { done: [], rest: null };
      const end = Math.max(words.at(-1)!.end_time, s.end_time ?? 0);
      const left = splitSentence({ begin_time: words[0].begin_time, end_time: end, text: text(words), words });
      return { done: left.filter((p) => /[\p{L}\p{N}]/u.test(p.text)), rest: null };
    }
    const done: Omit<TranscriptSentence, "id">[] = [];
    let from = 0;
    for (let i = 0; i < words.length && words[i].fixed; i++) {
      if (!endsPart(words[from], words[i])) continue;
      const part = words.slice(from, (from = i + 1));
      this.given += part.map(lettersOf).join("").length;
      done.push({ startMs: part[0].begin_time, endMs: part.at(-1)!.end_time, text: text(part) });
    }
    const rest = words.slice(from);
    return { done, rest: rest.length ? { startMs: rest[0].begin_time, endMs: rest.at(-1)!.end_time, text: text(rest) } : null };
  }
}

/** Send one audio file to the file transcription service and wait for its sentences. */
async function transcribeOne(audioOut: string): Promise<HeardSentence[]> {
    const asr = getActiveAsrConfig();
    if (!asr.apiKey) {
      throw new ApiKeyRequiredError("Missing Qianwen / Aliyun API key for audio transcription");
    }
    // Upload to the service's temporary storage (Qianwen endpoint, Dashscope as fallback).
    const fetchPolicy = async (baseUrl: string) => {
      const policyUrl = `${baseUrl}/uploads?action=getPolicy&model=${encodeURIComponent(
        asr.filetransModel
      )}`;
      const polResp = await fetch(policyUrl, {
        headers: {
          Authorization: `Bearer ${asr.apiKey}`,
          "Content-Type": "application/json",
        },
      });
      if (!polResp.ok) {
        throw new Error(
          `Upload policy failed (${polResp.status}): ${(await polResp.text()).slice(0, 300)}`
        );
      }
      const parsed = (await polResp.json()) as any;
      if (!parsed?.data?.upload_host) {
        throw new Error(`Invalid upload policy response: ${JSON.stringify(parsed).slice(0, 300)}`);
      }
      return parsed.data;
    };

    let policy: any;
    try {
      policy = await fetchPolicy(asr.nativeBaseUrl);
    } catch (err) {
      if (asr.provider === "qianwen" && !asr.nativeBaseUrl.includes("dashscope.aliyuncs.com")) {
        policy = await fetchPolicy("https://dashscope.aliyuncs.com/api/v1");
      } else {
        throw err;
      }
    }

    const fileName = `${crypto.randomBytes(4).toString("hex")}-${path.basename(audioOut)}`;
    const ossKey = `${policy.upload_dir}/${fileName}`;
    const form = new FormData();
    form.append("OSSAccessKeyId", policy.oss_access_key_id);
    form.append("Signature", policy.signature);
    form.append("policy", policy.policy);
    form.append("x-oss-object-acl", policy.x_oss_object_acl);
    form.append("x-oss-forbid-overwrite", policy.x_oss_forbid_overwrite);
    form.append("key", ossKey);
    form.append("success_action_status", "200");
    form.append("file", new Blob([fs.readFileSync(audioOut)], { type: "audio/mp4" }), fileName);

    const upResp = await fetch(policy.upload_host, { method: "POST", body: form });
    if (!upResp.ok) {
      throw new Error(`OSS upload failed (${upResp.status}): ${(await upResp.text()).slice(0, 300)}`);
    }
    const ossUrl = `oss://${ossKey}`;

    // Submit the job, then poll until it is done.
    const subResp = await fetch(
      `${asr.nativeBaseUrl}/services/audio/asr/transcription`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${asr.apiKey}`,
          "Content-Type": "application/json",
          "X-DashScope-Async": "enable",
          "X-DashScope-OssResourceResolve": "enable",
        },
        body: JSON.stringify({
          model: asr.filetransModel,
          input: { file_urls: [ossUrl] },
          parameters: {},
        }),
      }
    );
    const subJson = (await subResp.json()) as any;
    const taskId = subJson.output?.task_id;
    if (!subResp.ok || !taskId) {
      throw new Error(`Filetrans submit failed: ${JSON.stringify(subJson).slice(0, 400)}`);
    }

    // Poll often at first: the first piece decides how soon the page shows words.
    let taskResult: any;
    const pollStart = Date.now();
    let transientErrors = 0;
    while (true) {
      if (Date.now() - pollStart > 20 * 60 * 1000) {
        throw new Error(`Filetrans task ${taskId} timed out after 20 minutes`);
      }
      await new Promise((r) => setTimeout(r, Date.now() - pollStart < 15_000 ? 800 : 2000));
      try {
        const poll = await fetch(`${asr.nativeBaseUrl}/tasks/${taskId}`, {
          headers: { Authorization: `Bearer ${asr.apiKey}` },
        });
        if (!poll.ok) {
          throw new Error(`Poll HTTP ${poll.status}`);
        }
        taskResult = await poll.json();
        transientErrors = 0;
      } catch (err) {
        transientErrors++;
        if (transientErrors >= 5) throw err;
        continue;
      }
      const status = taskResult.output?.task_status;
      if (status === "SUCCEEDED") break;
      if (status === "FAILED" || status === "CANCELED") {
        if (/NO_VALID_FRAGMENT/.test(taskResult.output?.code)) return [];
        throw new Error(`Filetrans ${status}: ${taskResult.output?.code}`);
      }
    }

    const subRes = taskResult.output.results?.[0];
    if (!subRes || subRes.subtask_status !== "SUCCEEDED") {
      throw new Error(`Filetrans subtask failed: ${JSON.stringify(subRes)}`);
    }
    const dlResp = await fetch(subRes.transcription_url);
    if (!dlResp.ok) {
      throw new Error(`Failed to download transcription JSON (${dlResp.status})`);
    }
    const json = (await dlResp.json()) as any;

    return ((json.transcripts?.[0]?.sentences || []) as HeardSentence[]).filter((s) => s.text && s.text.trim());
}

const FIRST_MS = 15_000;
const PIECE_MS = 30_000;
const OVERLAP_MS = 3_000;

/**
 * Transcribe part of a sound file, piece by piece from its start, and hand over each piece as soon as it
 * is heard. One piece at a time: the words that come first are what the page and the note wait for, so
 * later pieces must not compete with them. The first piece is short, because it decides how soon the
 * first words appear. Pieces overlap by a few seconds; a sentence belongs to the piece that holds its
 * middle, so nothing is cut or doubled.
 */
export async function transcribeMedia(
  mediaPath: string,
  workDir: string,
  range: { from: number; to: number },
  onPiece: (heard: Omit<TranscriptSentence, "id">[], heardTo: number) => void,
  onStep?: (step: "cut" | "listen") => void
): Promise<void> {
  if (!getActiveAsrConfig().apiKey) {
    throw new ApiKeyRequiredError("Missing Qianwen / Aliyun API key for audio transcription");
  }
  const tag = crypto.randomBytes(3).toString("hex");
  let next: Promise<string> | null = null;
  const pieces: { from: number; to: number; file: string }[] = [];
  for (let at = range.from; at < range.to; ) {
    const len = at === range.from ? FIRST_MS : PIECE_MS;
    const to = range.to - (at + len) < 20_000 ? range.to : at + len;
    pieces.push({ from: at, to, file: path.join(workDir, `_piece-${tag}-${pieces.length}.m4a`) });
    at = to;
  }
  // Cut each piece straight from the original file: extracting the whole file first delayed a 2-hour
  // 4K recording by some 40 s. Quiet rooms lose speech in file transcription, so level each piece.
  const cut = async (p: (typeof pieces)[0]) => {
    const a = Math.max(0, p.from - OVERLAP_MS);
    await runFfmpeg([
      "-y", "-ss", String(a / 1000), "-t", String((p.to + OVERLAP_MS - a) / 1000), "-i", mediaPath,
      "-vn", "-af", "highpass=f=100,lowpass=f=7500,loudnorm=I=-16:TP=-1.5:LRA=11",
      "-ar", "16000", "-ac", "1", "-c:a", "aac", "-b:a", "48k", p.file,
    ]);
    return p.file;
  };
  try {
    for (const [n, p] of pieces.entries()) {
      onStep?.("cut");
      const file = await (next ?? cut(p));
      onStep?.("listen");
      // Only the cutting of the next piece runs ahead; it costs the current one nothing.
      next = pieces[n + 1] ? cut(pieces[n + 1]) : null;
      next?.catch(() => {});
      let heard: HeardSentence[] = [];
      for (let attempt = 1; ; attempt++) {
        try {
          heard = await transcribeOne(file);
          break;
        } catch (err) {
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 1500 * attempt));
        }
      }
      const offset = Math.max(0, p.from - OVERLAP_MS);
      const mine = heard
        .flatMap((s) => splitSentence(s, offset))
        .filter((s) => {
          const mid = (s.startMs + s.endMs) / 2;
          return mid >= p.from && (mid < p.to || n === pieces.length - 1);
        })
        .sort((x, y) => x.startMs - y.startMs);
      onPiece(mine, p.to);
      fs.rmSync(file, { force: true });
    }
  } finally {
    await next?.catch(() => {});
    for (const p of pieces) fs.rmSync(p.file, { force: true });
  }
}

/** Why transcription is not running. The recording itself goes on in every case. */
export type AsrProblem = "nokey" | "auth" | "offline" | "failed";

export interface RealtimeAsrCallbacks {
  onInterim: (text: string, beginMs: number) => void;
  onFinal: (sentence: TranscriptSentence) => void;
  onStatus: (status: "connecting" | "connected" | "reconnecting" | "closed", problem?: AsrProblem, detail?: string) => void;
}

const BYTES_PER_MS = 32; // 16 kHz, 16-bit, mono
const KEEP_SENT_MS = 60_000;

interface Chunk {
  pcm: Buffer;
  startMs: number;
  sent: boolean;
}

/**
 * Quieter, noise-floor-heavy microphones (e.g. a phone on a desk) made the raw streaming ASR
 * hear fragments like "这个M。然后。". Before sending 16 kHz PCM to the service, remove rumble
 * and hiss (100 Hz high-pass + 7.5 kHz low-pass) and level speech with a gentle automatic gain
 * (target about −18 dBFS RMS, capped at +20 dB). Same length out as in, so timestamps do not change.
 */
class PcmNormalizer {
  private hx1 = 0;
  private hx2 = 0;
  private hy1 = 0;
  private hy2 = 0;
  private lx1 = 0;
  private lx2 = 0;
  private ly1 = 0;
  private ly2 = 0;
  private gain = 1;

  // RBJ biquads at 16 kHz, Q = 0.7071.
  private readonly hp = (() => {
    const w = (2 * Math.PI * 100) / 16000;
    const c = Math.cos(w);
    const a = Math.sin(w) / (2 * 0.7071);
    const a0 = 1 + a;
    return [(1 + c) / 2 / a0, -(1 + c) / a0, (1 + c) / 2 / a0, (-2 * c) / a0, (1 - a) / a0];
  })();
  private readonly lp = (() => {
    const w = (2 * Math.PI * 7500) / 16000;
    const c = Math.cos(w);
    const a = Math.sin(w) / (2 * 0.7071);
    const a0 = 1 + a;
    return [(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, (-2 * c) / a0, (1 - a) / a0];
  })();

  process(pcm: Buffer): Buffer {
    const n = Math.floor(pcm.length / 2);
    if (n === 0) return Buffer.alloc(0);
    const x = new Float32Array(n);
    const [hb0, hb1, hb2, ha1, ha2] = this.hp;
    const [lb0, lb1, lb2, la1, la2] = this.lp;
    let { hx1, hx2, hy1, hy2, lx1, lx2, ly1, ly2 } = this;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = pcm.readInt16LE(i * 2) / 32768;
      const h = hb0 * v + hb1 * hx1 + hb2 * hx2 - ha1 * hy1 - ha2 * hy2;
      hx2 = hx1;
      hx1 = v;
      hy2 = hy1;
      hy1 = h;
      const l = lb0 * h + lb1 * lx1 + lb2 * lx2 - la1 * ly1 - la2 * ly2;
      lx2 = lx1;
      lx1 = h;
      ly2 = ly1;
      ly1 = l;
      x[i] = l;
      sum += l * l;
    }
    this.hx1 = hx1;
    this.hx2 = hx2;
    this.hy1 = hy1;
    this.hy2 = hy2;
    this.lx1 = lx1;
    this.lx2 = lx2;
    this.ly1 = ly1;
    this.ly2 = ly2;

    const rms = Math.sqrt(sum / n);
    const desired = rms < 10 ** (-48 / 20) ? 1 : Math.min(10, Math.max(0.5, 10 ** (-18 / 20) / Math.max(rms, 1e-9)));
    this.gain += (desired - this.gain) * (desired > this.gain ? 0.25 : 0.1);
    const gain = this.gain;
    const out = Buffer.allocUnsafe(n * 2);
    for (let i = 0; i < n; i++) {
      const v = Math.max(-1, Math.min(1, Math.tanh(x[i] * gain)));
      out.writeInt16LE(Math.round(v * 32767), i * 2);
    }
    return out;
  }
}

/**
 * Streaming recognition that survives dropped connections.
 *
 * Every chunk stays in `queue` until a finished sentence covers it. After a reconnect the queue is
 * sent again from its first chunk, and that chunk's position in the recording becomes the new time
 * offset. So no speech is lost and later sentences keep their real time.
 */
export class RealtimeAsrSession {
  private ws: WebSocket | null = null;
  private taskId = "";
  private ready = false;
  private stopped = false;
  private finishing = false;
  private failures = 0;
  private baseMs = 0;
  private cutter = new SentenceCutter();
  private receivedMs: number;
  private confirmedMs: number;
  private queue: Chunk[] = [];
  private normalizer = new PcmNormalizer();
  private nextId: number;
  private problem: AsrProblem | undefined;
  private pump: NodeJS.Timeout | null = null;
  private gotPong = false;
  private quiet = false;
  private waitingPongSince = 0;
  private asr = getActiveAsrConfig();

  constructor(private cb: RealtimeAsrCallbacks, resume: { sentences: number; offsetMs: number }) {
    this.nextId = resume.sentences + 1;
    this.receivedMs = resume.offsetMs;
    this.confirmedMs = resume.offsetMs;
  }

  start(): void {
    this.asr = getActiveAsrConfig();
    if (!this.asr.apiKey) {
      this.problem = "nokey";
      this.cb.onStatus("closed", "nokey");
      return;
    }
    this.pump = setInterval(() => this.flush(), 50);
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;
    this.ready = false;
    this.gotPong = false;
    this.waitingPongSince = 0;
    this.taskId = crypto.randomUUID();
    const ws = new WebSocket(this.asr.wsUrl, {
      headers: { Authorization: `Bearer ${this.asr.apiKey}` },
      handshakeTimeout: 8000,
    });
    this.ws = ws;
    const fail = (problem: AsrProblem, detail: string) => {
      this.problem = problem;
      if (!this.stopped) this.cb.onStatus("reconnecting", problem, detail);
    };

    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          header: { action: "run-task", task_id: this.taskId, streaming: "duplex" },
          payload: {
            input: {},
            task_group: "audio",
            task: "asr",
            function: "recognition",
            model: this.asr.streamingModel,
            parameters: { format: "pcm", sample_rate: 16000, heartbeat: true },
          },
        })
      );
    });

    // A dropped network does not close the socket by itself, so ask for a sign of life.
    const ping = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const silent = this.gotPong && this.waitingPongSince && Date.now() - this.waitingPongSince > 9000;
      if (silent || ws.bufferedAmount > 256_000) {
        fail("offline", "No answer from the speech service");
        ws.terminate();
        return;
      }
      if (!this.waitingPongSince) this.waitingPongSince = Date.now();
      ws.ping();
    }, 3000);
    ws.on("pong", () => {
      this.gotPong = true;
      this.waitingPongSince = 0;
    });

    ws.on("message", (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }
      const ev = msg.header?.event;
      if (ev === "task-started") {
        this.queue.forEach((c) => (c.sent = false));
        this.baseMs = this.queue[0]?.startMs ?? this.receivedMs;
        this.cutter = new SentenceCutter();
        this.ready = true;
        this.failures = 0;
        this.problem = undefined;
        this.cb.onStatus("connected");
      } else if (ev === "result-generated") {
        const s = msg.payload?.output?.sentence;
        if (!s || s.heartbeat || !s.text?.trim()) return;
        const { done, rest } = this.cutter.take(s, Boolean(s.sentence_end));
        for (const p of done) {
          this.confirmedMs = Math.max(this.confirmedMs, this.baseMs + p.endMs);
          this.cb.onFinal({ id: this.nextId++, startMs: this.baseMs + p.startMs, endMs: this.baseMs + p.endMs, text: p.text });
        }
        while (this.queue.length && this.queue[0].sent && this.endOf(this.queue[0]) <= this.confirmedMs) this.queue.shift();
        this.cb.onInterim(rest?.text ?? "", this.baseMs + (rest?.startMs ?? 0));
      } else if (ev === "task-finished") {
        ws.close();
      } else if (ev === "task-failed") {
        const why = msg.header?.error_message || "Recognition task failed";
        // The service gives up after about 20 seconds of silence. Start again without alarming anyone.
        if (/timeout/i.test(why)) this.quiet = true;
        else fail("failed", why);
        ws.close();
      }
    });

    ws.on("error", (err: any) => {
      const text = `${err.code || ""} ${err.message || ""}`;
      fail(
        /\b40[13]\b/.test(text) ? "auth" : /ENOTFOUND|ECONN|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|EAI_AGAIN|timed out/i.test(text) ? "offline" : "failed",
        text.trim()
      );
    });

    ws.on("close", () => {
      clearInterval(ping);
      this.ready = false;
      if (this.stopped || this.finishing) return;
      this.failures++;
      if (this.quiet) this.failures = 0;
      else if (!this.problem) fail("offline", "Connection closed");
      this.quiet = false;
      setTimeout(() => this.connect(), Math.min(8000, 800 * this.failures + 100));
    });
  }

  private endOf(c: Chunk): number {
    return c.startMs + c.pcm.length / BYTES_PER_MS;
  }

  /** Sends waiting audio. A backlog goes out at about four times real speed. */
  private flush(): void {
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    let budget = 2;
    for (const c of this.queue) {
      if (c.sent) continue;
      if (budget-- === 0) break;
      this.ws.send(c.pcm);
      c.sent = true;
    }
    // Long silence never becomes a sentence, so do not keep it for ever.
    while (this.queue.length && this.queue[0].sent && this.receivedMs - this.queue[0].startMs > KEEP_SENT_MS) this.queue.shift();
  }

  push(pcm: Buffer): void {
    if (this.stopped || this.problem === "nokey") return;
    const audio = this.normalizer.process(pcm);
    if (audio.length === 0) return;
    this.queue.push({ pcm: audio, startMs: this.receivedMs, sent: false });
    this.receivedMs += audio.length / BYTES_PER_MS;
  }

  /** Finishes recognition. Returns where untranscribed speech starts, or null when all of it was heard. */
  async stop(): Promise<number | null> {
    const until = async (ok: () => boolean, ms: number) => {
      const end = Date.now() + ms;
      while (!ok() && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
      return ok();
    };
    const waiting = () => this.queue.some((c) => !c.sent);
    const backlogMs = this.queue.filter((c) => !c.sent).length * 100;
    const drained = !this.problem && (await until(() => this.ready && !waiting(), 6000 + backlogMs / 3));
    let finished = false;
    if (drained && this.ws) {
      this.finishing = true;
      const ws = this.ws;
      ws.send(
        JSON.stringify({
          header: { action: "finish-task", task_id: this.taskId, streaming: "duplex" },
          payload: { input: {} },
        })
      );
      finished = await until(() => ws.readyState === WebSocket.CLOSED, 8000);
    }
    this.stopped = true;
    if (this.pump) clearInterval(this.pump);
    this.ws?.terminate();
    this.cb.onStatus("closed");
    return finished && !this.problem ? null : this.confirmedMs;
  }
}
