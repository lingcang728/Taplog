import { api, isKeyRequired } from "../api";
import type { TalkMeta } from "../types";
import { dateTitle } from "./text";

export type Mode = { mic: boolean; sys: boolean; scr: boolean; deviceId?: string };
export type StartError = "nomic" | "denied" | "busy" | "nosound" | "noserver" | "auth" | "cancelled";
export class RecError extends Error {
  constructor(public code: StartError) {
    super(code);
  }
}

/** Things worth telling the user while recording. Only `lost` and `disk` stop the recording. */
export type Trouble = "silent" | "server" | "offline" | "auth" | "nokey" | "failed" | "notes" | "sysended";
export type Stopped = "mic" | "sys" | "disk";

const PCM_WORKLET = `
registerProcessor("pcm16k", class extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.pos = 0; this.sum = 0; this.n = 0; this.out = new Int16Array(1600); this.len = 0; }
  process([input]) {
    const ch = input[0];
    const frames = ch ? ch.length : 128;
    for (let i = 0; i < frames; i++) {
      let v = 0;
      if (ch) { for (const c of input) v += c[i]; v /= input.length; }
      this.sum += v; this.n++; this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        this.out[this.len++] = Math.max(-1, Math.min(1, this.sum / this.n)) * 32767;
        this.sum = 0; this.n = 0;
        if (this.len === 1600) { this.port.postMessage(this.out.slice().buffer); this.len = 0; }
      }
    }
    return true;
  }
});`;

// Speech far from the laptop must not be treated as noise, and true silence must stay recognisable.
const MIC = { echoCancellation: false, noiseSuppression: false, autoGainControl: true };

async function openMic(deviceId?: string): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { ...MIC, deviceId: deviceId ? { ideal: deviceId } : undefined } });
  } catch (e: any) {
    throw new RecError(e.name === "NotAllowedError" ? "denied" : e.name === "NotFoundError" ? "nomic" : "busy");
  }
}

async function openComputer(): Promise<MediaStream> {
  let s: MediaStream;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: "include",
    } as DisplayMediaStreamOptions);
  } catch {
    throw new RecError("cancelled");
  }
  return s;
}

export class Recorder {
  readonly wave: AnalyserNode;
  talk!: TalkMeta;
  /** Set by the page. */
  onMessage: (m: any) => void = () => {};
  onTrouble: (t: Trouble | null) => void = () => {};
  onStopped: (why: Stopped) => void = () => {};

  private ctx = new AudioContext();
  private mix: MediaStreamAudioDestinationNode;
  private micLevel: AnalyserNode;
  private mic: { stream: MediaStream; node: AudioNode } | null = null;
  private sys: { stream: MediaStream; node: AudioNode } | null = null;
  private screen: MediaStream | null = null;
  private rec!: MediaRecorder;
  private ws: WebSocket | null = null;
  private linked = false;
  private ended = false;
  private seq = { 1: 0, 2: 0 };
  private waiting: { kind: 1 | 2; seq: number; frame: Uint8Array }[] = [];
  private samples = 0;
  private work: Promise<void> = Promise.resolve();
  private troubles = new Set<Trouble>();
  private silentSince = 0;
  private timer = 0;

  private constructor(private mode: Mode) {
    this.mix = this.ctx.createMediaStreamDestination();
    this.wave = this.ctx.createAnalyser();
    this.wave.fftSize = 2048;
    this.micLevel = this.ctx.createAnalyser();
    this.micLevel.fftSize = 2048;
  }

  /** Opens the devices first, then the talk on the server, so a failed start leaves nothing behind. */
  static async start(mode: Mode): Promise<Recorder> {
    const r = new Recorder(mode);
    try {
      // The picker needs a fresh click, so it comes before the microphone.
      if (mode.sys || mode.scr) {
        const s = await openComputer();
        r.screen = s;
        if (mode.sys) {
          if (!s.getAudioTracks().length) throw new RecError("nosound");
          r.useSys(s);
        }
      }
      if (mode.mic) r.useMic(await openMic(mode.deviceId));
      await r.ctx.resume();
      const url = URL.createObjectURL(new Blob([PCM_WORKLET], { type: "text/javascript" }));
      await r.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      try {
        r.talk = await api.create(dateTitle(), mode.mic ? "mic" : "system", mode.scr);
      } catch (err) {
        if (isKeyRequired(err)) throw new RecError("auth");
        throw new RecError("noserver");
      }
      r.run();
      return r;
    } catch (e) {
      r.release();
      throw e instanceof RecError ? e : new RecError("busy");
    }
  }

  get elapsedMs() {
    return this.samples / 16;
  }

  private useMic(stream: MediaStream) {
    const node = this.ctx.createMediaStreamSource(stream);
    node.connect(this.mix);
    node.connect(this.wave);
    node.connect(this.micLevel);
    this.mic = { stream, node };
    stream.getAudioTracks()[0].onended = () => this.lost("mic");
  }

  private useSys(stream: MediaStream) {
    const audio = new MediaStream(stream.getAudioTracks());
    const node = this.ctx.createMediaStreamSource(audio);
    node.connect(this.mix);
    node.connect(this.wave);
    this.sys = { stream, node };
    stream.getAudioTracks()[0].onended = () => {
      if (!this.mic) return this.lost("sys");
      this.set("sysended", true);
      setTimeout(() => this.set("sysended", false), 8000);
    };
  }

  private run() {
    const pcm = new AudioWorkletNode(this.ctx, "pcm16k");
    this.ctx.createMediaStreamSource(this.mix.stream).connect(pcm).connect(this.ctx.destination);
    pcm.port.onmessage = (e) => {
      this.samples += 1600;
      this.send(1, new Uint8Array(e.data));
    };

    const tracks = [...this.mix.stream.getAudioTracks(), ...(this.mode.scr ? this.screen!.getVideoTracks() : [])];
    this.rec = new MediaRecorder(new MediaStream(tracks), {
      mimeType: this.mode.scr ? "video/webm;codecs=vp8,opus" : "audio/webm;codecs=opus",
      audioBitsPerSecond: 96_000,
      videoBitsPerSecond: 1_500_000,
    });
    this.rec.ondataavailable = (e) => {
      if (e.data.size) this.work = this.work.then(async () => this.send(2, new Uint8Array(await e.data.arrayBuffer())));
    };
    this.rec.start(2000);
    this.connect();
    this.timer = window.setInterval(() => this.listen(), 250);
    addEventListener("pagehide", this.leave);
    addEventListener("beforeunload", this.warn);
  }

  private connect() {
    const ws = new WebSocket(`${location.origin.replace("http", "ws")}/ws/live/${this.talk.id}`);
    this.ws = ws;
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.type === "hello" || m.type === "ack") {
        this.waiting = this.waiting.filter((f) => f.seq > (f.kind === 1 ? m.pcm : m.media));
        if (m.type === "hello") {
          this.waiting.forEach((f) => ws.send(f.frame as BufferSource));
          this.linked = true;
          this.set("server", false);
        }
      } else if (m.type === "asr_status") {
        (["offline", "auth", "nokey", "failed"] as const).forEach((p) => this.set(p, m.status !== "connected" && m.problem === p));
      } else if (m.type === "notes_status") {
        this.set("notes", m.status === "error");
      } else if (m.type === "fatal") {
        this.lost("disk");
      } else {
        if (m.type === "stopped") this.ended = true;
        this.onMessage(m);
      }
    };
    ws.onclose = (ev) => {
      this.linked = false;
      if (this.ended) return;
      if (ev.code === 4401 || ev.code === 4403) {
        this.set("auth", true);
        return;
      }
      this.set("server", true);
      setTimeout(() => this.connect(), 1000);
    };
  }

  private send(kind: 1 | 2, data: Uint8Array) {
    const seq = ++this.seq[kind];
    const frame = new Uint8Array(data.length + 5);
    frame[0] = kind;
    new DataView(frame.buffer).setUint32(1, seq);
    frame.set(data, 5);
    this.waiting.push({ kind, seq, frame });
    if (this.linked && this.ws!.readyState === WebSocket.OPEN) this.ws!.send(frame as BufferSource);
  }

  /** Quiet rooms still make a little noise. No signal at all for 5 seconds means something is wrong. */
  private listen() {
    if (this.rec.state !== "recording") return;
    const buf = new Float32Array(2048);
    (this.mic ? this.micLevel : this.wave).getFloatTimeDomainData(buf);
    if (buf.some((v) => Math.abs(v) > 1e-5)) {
      this.silentSince = 0;
      this.set("silent", false);
    } else if (!this.silentSince) this.silentSince = Date.now();
    else if (Date.now() - this.silentSince > 5000) this.set("silent", true);
  }

  private set(t: Trouble, on: boolean) {
    if (this.troubles.has(t) === on) return;
    on ? this.troubles.add(t) : this.troubles.delete(t);
    const order: Trouble[] = ["silent", "server", "offline", "auth", "nokey", "failed", "sysended", "notes"];
    this.onTrouble(order.find((x) => this.troubles.has(x)) ?? null);
  }

  private lost(why: Stopped) {
    if (this.ended || this.rec?.state !== "recording") return;
    this.pause();
    this.onStopped(why);
  }

  private pause() {
    this.rec.requestData();
    this.rec.pause();
    this.ctx.suspend();
  }

  private async resume() {
    this.silentSince = 0;
    this.set("silent", false);
    await this.ctx.resume();
    if (this.rec.state === "paused") this.rec.resume();
  }

  /** Switches to another microphone inside the same recording. */
  async changeMic(deviceId?: string) {
    const next = await openMic(deviceId);
    if (this.mic) {
      this.mic.stream.getTracks().forEach((t) => ((t.onended = null), t.stop()));
      this.mic.node.disconnect();
    }
    this.useMic(next);
    await this.resume();
  }

  async shareAgain() {
    const s = await openComputer();
    if (!s.getAudioTracks().length) {
      s.getTracks().forEach((t) => t.stop());
      throw new RecError("nosound");
    }
    this.sys?.node.disconnect();
    this.useSys(s);
    await this.resume();
  }

  /** Resolves once the server has everything. Waits for the server if it is away. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.set("silent", false);
    const last = new Promise((r) => (this.rec.onstop = r));
    this.rec.stop();
    await last;
    await this.work;
    this.release();
    while (!this.ended) {
      if (this.linked && this.ws!.readyState === WebSocket.OPEN) this.ws!.send(JSON.stringify({ type: "stop" }));
      await new Promise((r) => setTimeout(r, 300));
    }
    this.ws?.close();
    removeEventListener("pagehide", this.leave);
    removeEventListener("beforeunload", this.warn);
  }

  private release() {
    [this.mic?.stream, this.sys?.stream, this.screen].forEach((s) => s?.getTracks().forEach((t) => ((t.onended = null), t.stop())));
    if (this.ctx.state !== "closed") this.ctx.close();
  }

  private leave = () => navigator.sendBeacon(`/api/talks/${this.talk.id}/end`);
  private warn = (e: BeforeUnloadEvent) => e.preventDefault();
}
