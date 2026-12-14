import React, { useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { ArrowDown, Sparkles, Square } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass";
import { fmtMs } from "../api";
import { QaPanel } from "../components/QaPanel";
import type { LiveSessionConfig } from "./PreRecordPage";
import type { LiveQuestion, NoteBlock, NoteDocument, TranscriptSentence } from "../types";

interface RecordPageProps {
  session: LiveSessionConfig;
  onFinished: (talkId: string) => void;
}

function downsampleToInt16(float32: Float32Array, inRate: number, outRate = 16000): Int16Array {
  if (inRate === outRate) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = inRate / outRate;
  const newLen = Math.round(float32.length / ratio);
  const out = new Int16Array(newLen);
  for (let i = 0; i < newLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(float32.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += float32[j];
    const avg = end > start ? sum / (end - start) : 0;
    const s = Math.max(-1, Math.min(1, avg));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function withTag(tagByte: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(payload.byteLength + 1);
  out[0] = tagByte;
  out.set(payload, 1);
  return out;
}

export const RecordPage: React.FC<RecordPageProps> = ({ session, onFinished }) => {
  const [sentences, setSentences] = useState<TranscriptSentence[]>([]);
  const [interim, setInterim] = useState<string>("");
  const [liveNote, setLiveNote] = useState<NoteDocument | null>(null);
  const [questions, setQuestions] = useState<LiveQuestion[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [levelPct, setLevelPct] = useState(0);
  const [asrStatus, setAsrStatus] = useState<
    "connecting" | "connected" | "reconnecting" | "closed"
  >("connecting");
  const [notesStatus, setNotesStatus] = useState<"idle" | "generating" | "error">("idle");
  const [flashedBlockId, setFlashedBlockId] = useState<string | null>(null);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const [stopping, setStopping] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const txScrollRef = useRef<HTMLDivElement>(null);
  const notesScrollRef = useRef<HTMLDivElement>(null);
  const userScrolledUpRef = useRef(false);

  useEffect(() => {
    const startWall = Date.now();
    const timer = setInterval(() => setElapsedMs(Date.now() - startWall), 500);

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${proto}//${location.host}/ws/live/${encodeURIComponent(session.talkId)}`
    );
    ws.binaryType = "arraybuffer";
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "asr_interim") {
          setInterim(msg.text || "");
        } else if (msg.type === "asr_final") {
          setInterim("");
          setSentences((prev) => [...prev, msg.sentence]);
        } else if (msg.type === "asr_status") {
          setAsrStatus(msg.status);
        } else if (msg.type === "notes_status") {
          setNotesStatus(msg.status);
        } else if (msg.type === "note_block_added") {
          setLiveNote(msg.note);
          if (userScrolledUpRef.current) setHasNewBelow(true);
        } else if (msg.type === "note_block_replaced") {
          setLiveNote(msg.note);
          setFlashedBlockId(msg.block.id);
          setTimeout(() => setFlashedBlockId(null), 2500);
        } else if (msg.type === "question_saved") {
          setQuestions((prev) => [...prev, msg.question]);
        } else if (msg.type === "recording_stopped") {
          onFinished(session.talkId);
        }
      } catch {}
    };

    // 1. PCM audio streaming -> 0x01 binary frames (16kHz mono Int16)
    const audioCtx = new AudioContext();
    const src = audioCtx.createMediaStreamSource(session.audioStream);
    const proc = audioCtx.createScriptProcessor(4096, 1, 1);
    let pcmQueue: Int16Array[] = [];
    let pcmSamples = 0;

    proc.onaudioprocess = (e) => {
      const ch = e.inputBuffer.getChannelData(0);
      let maxDev = 0;
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i]);
        if (a > maxDev) maxDev = a;
      }
      setLevelPct(Math.min(100, Math.round(maxDev * 280)));

      const int16 = downsampleToInt16(ch, audioCtx.sampleRate, 16000);
      pcmQueue.push(int16);
      pcmSamples += int16.length;
      if (pcmSamples >= 1600 && ws.readyState === WebSocket.OPEN) {
        const merged = new Int16Array(pcmSamples);
        let offset = 0;
        for (const q of pcmQueue) {
          merged.set(q, offset);
          offset += q.length;
        }
        pcmQueue = [];
        pcmSamples = 0;
        ws.send(withTag(0x01, new Uint8Array(merged.buffer)));
      }
    };
    src.connect(proc);
    proc.connect(audioCtx.destination);

    // 2. Decoupled MediaRecorder -> 0x02 binary frames every 2s
    const tracks = [
      ...session.audioStream.getAudioTracks(),
      ...(session.videoStream ? session.videoStream.getVideoTracks() : []),
    ];
    const combined = new MediaStream(tracks);
    const mime =
      [
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "audio/webm;codecs=opus",
        "audio/webm",
      ].find((m) => MediaRecorder.isTypeSupported(m)) || "";
    const rec = new MediaRecorder(combined, mime ? { mimeType: mime } : undefined);
    recorderRef.current = rec;
    rec.ondataavailable = async (ev) => {
      if (ev.data && ev.data.size > 0 && ws.readyState === WebSocket.OPEN) {
        const ab = await ev.data.arrayBuffer();
        ws.send(withTag(0x02, new Uint8Array(ab)));
      }
    };
    rec.start(2000);

    return () => {
      clearInterval(timer);
      try {
        rec.stop();
      } catch {}
      proc.disconnect();
      src.disconnect();
      audioCtx.close().catch(() => {});
      session.audioStream.getTracks().forEach((t) => t.stop());
      session.videoStream?.getTracks().forEach((t) => t.stop());
      ws.close();
    };
  }, [session]);

  useEffect(() => {
    if (txScrollRef.current) {
      txScrollRef.current.scrollTop = txScrollRef.current.scrollHeight;
    }
  }, [sentences, interim]);

  useEffect(() => {
    const el = notesScrollRef.current;
    if (el && !userScrolledUpRef.current) {
      el.scrollTop = el.scrollHeight;
    }
    const t = setTimeout(() => (window as any).lucide?.createIcons?.(), 30);
    return () => clearTimeout(t);
  }, [liveNote]);

  function handleNotesScroll() {
    const el = notesScrollRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    userScrolledUpRef.current = !nearBottom;
    if (nearBottom) setHasNewBelow(false);
  }

  function handleStop() {
    if (stopping) return;
    setStopping(true);
    try {
      recorderRef.current?.stop();
    } catch {}
    setTimeout(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: "stop" }));
      } else {
        onFinished(session.talkId);
      }
    }, 350);
  }

  return (
    <div className="grid h-dvh grid-rows-[auto_minmax(0,1fr)] bg-[var(--bg)]">
      {/* Unified Studio Header — 40px Glass controls + P4 visibility of status */}
      <header className="flex h-14 items-center justify-between gap-4 border-b border-[var(--line)] bg-[var(--paper)] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--caveat-soft)] px-2.5 py-1 font-mono text-[12px] font-semibold text-[var(--caveat)] tabular-nums">
            <span className="size-2 animate-pulse rounded-full bg-[var(--caveat)]" />
            {fmtMs(elapsedMs)}
          </span>

          <div
            aria-label={`Audio input level ${levelPct}%`}
            className="h-2 w-16 shrink-0 overflow-hidden rounded-full border border-[var(--line)] bg-[var(--soft)]"
          >
            <div
              className="h-full rounded-full bg-[var(--theme)] transition-[width] duration-75"
              style={{ width: `${levelPct}%` }}
            />
          </div>

          <span className="min-w-0 truncate text-[14.5px] font-semibold text-[var(--ink)]">
            {session.title}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {/* P4 Status Indicators (plain badges per layout.md) */}
          <div className="hidden items-center gap-2 lg:flex">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink2)]">
              <span
                className={`size-1.5 rounded-full ${
                  asrStatus === "connected"
                    ? "bg-[var(--example)]"
                    : asrStatus === "closed"
                    ? "bg-[var(--caveat)]"
                    : "bg-[var(--qa)]"
                }`}
              />
              ASR{" "}
              {asrStatus === "connected"
                ? "Live"
                : asrStatus === "reconnecting"
                ? "Reconnecting"
                : asrStatus === "connecting"
                ? "Connecting"
                : "Closed"}
            </span>

            <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--soft)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--ink2)]">
              <span
                className={`size-1.5 rounded-full ${
                  notesStatus === "error"
                    ? "bg-[var(--caveat)]"
                    : notesStatus === "generating"
                    ? "animate-pulse bg-[var(--theme)]"
                    : "bg-[var(--muted)]"
                }`}
              />
              Notes{" "}
              {notesStatus === "generating"
                ? "Updating"
                : notesStatus === "error"
                ? "Retrying"
                : "Ready"}
            </span>
          </div>

          <GlassButton
            size="md"
            material="clear"
            icon={<Sparkles />}
            iconPosition="start"
            disabled={notesStatus === "generating" || sentences.length === 0}
            onClick={() => wsRef.current?.send(JSON.stringify({ type: "trigger_live_note" }))}
          >
            {notesStatus === "generating" ? "Updating…" : "Generate Block"}
          </GlassButton>

          <GlassButton
            size="md"
            material="tinted"
            className="bg-[#C25419] text-white"
            icon={<Square />}
            iconPosition="start"
            disabled={stopping}
            onClick={handleStop}
          >
            {stopping ? "Saving…" : "Stop & Finish"}
          </GlassButton>
        </div>
      </header>

      {/* 3-Column Studio Workspace */}
      <main className="grid min-h-0 grid-cols-[26%_minmax(0,1fr)_28%] gap-3 p-3">
        {/* Left: Live Transcript */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--paper)]">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--ink)]">
            <span>Transcript</span>
            <span className="font-mono text-[11.5px] font-normal text-[var(--muted)] tabular-nums">
              {sentences.length}
            </span>
          </div>
          <div ref={txScrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
            {sentences.length === 0 && !interim && (
              <div className="py-10 text-center text-[13px] text-[var(--muted)]">
                Listening for speech…
              </div>
            )}
            {sentences.map((s) => (
              <div
                key={s.id}
                className="grid grid-cols-[44px_minmax(0,1fr)] gap-2.5 border-b border-[var(--line)]/60 py-2.5 text-[13px] leading-relaxed last:border-b-0"
              >
                <span className="font-mono text-[11.5px] text-[var(--muted)] tabular-nums">
                  {fmtMs(s.startMs)}
                </span>
                <span className="text-[var(--ink)]">{s.text}</span>
              </div>
            ))}
            {interim && (
              <div className="grid grid-cols-[44px_minmax(0,1fr)] gap-2.5 py-2.5 text-[13px] leading-relaxed text-[var(--muted)] italic">
                <span className="font-mono text-[11.5px] tabular-nums">{fmtMs(elapsedMs)}</span>
                <span>{interim}</span>
              </div>
            )}
          </div>
        </section>

        {/* Center: Growing Visual Notes Canvas */}
        <section className="relative flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--bg)]">
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--line)] bg-[var(--paper)] px-4 py-2.5 text-[12.5px] font-semibold text-[var(--ink)]">
            <span>Live Notes</span>
            <span className="font-mono text-[11.5px] font-normal text-[var(--muted)] tabular-nums">
              {liveNote?.blocks.length || 0} blocks
            </span>
          </div>

          <div
            ref={notesScrollRef}
            onScroll={handleNotesScroll}
            className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
          >
            {(!liveNote || liveNote.blocks.length === 0) && (
              <div className="mx-auto my-12 max-w-sm text-center text-[13px] text-[var(--muted)]">
                Blocks appear every ~2 minutes, or click Generate Block above once sentences arrive.
              </div>
            )}

            {(liveNote?.blocks || []).map((blk: NoteBlock) => {
              const sanitized = DOMPurify.sanitize(blk.html || "", {
                USE_PROFILES: { html: true, svg: true, svgFilters: true },
                ADD_ATTR: ["data-lucide", "viewBox", "data-visual-type", "data-visual-relation"],
              });
              const hasCaveat = blk.sources.some((s) => s.kind === "caveat");
              const isFlashed = flashedBlockId === blk.id;
              return (
                <div
                  key={blk.id}
                  className={`note-block ${hasCaveat ? "has-caveat" : ""} ${
                    isFlashed ? "conflict-flash" : ""
                  }`}
                >
                  <div className="blk-head">
                    <h3 className="blk-title">{blk.title}</h3>
                    <div className="src-pills">
                      {blk.updatedReason && (
                        <span className="update-tag">Updated: {blk.updatedReason}</span>
                      )}
                      {blk.sources.map((src, i) => (
                        <span key={i} className={`src-pill k-${src.kind}`}>
                          {src.kind} · {fmtMs(src.startMs ?? 0)}
                        </span>
                      ))}
                    </div>
                  </div>
                  {blk.html ? (
                    <div className="blk-body" dangerouslySetInnerHTML={{ __html: sanitized }} />
                  ) : (
                    <ul className="plain-list">
                      {blk.plain.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          {hasNewBelow && (
            <div className="pointer-events-none absolute inset-x-0 bottom-4 flex justify-center">
              <div className="pointer-events-auto">
                <GlassButton
                  size="sm"
                  material="tinted"
                  className="bg-[#17808E] text-white"
                  icon={<ArrowDown />}
                  iconPosition="start"
                  onClick={() => {
                    userScrolledUpRef.current = false;
                    setHasNewBelow(false);
                    if (notesScrollRef.current) {
                      notesScrollRef.current.scrollTop = notesScrollRef.current.scrollHeight;
                    }
                  }}
                >
                  New note below
                </GlassButton>
              </div>
            </div>
          )}
        </section>

        {/* Right: Live Q&A */}
        <section className="flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--paper)]">
          <QaPanel
            talkId={session.talkId}
            mode="live"
            elapsedMs={elapsedMs}
            savedLiveQuestions={questions}
            onQuestionSaved={(q) => setQuestions((prev) => [...prev, q])}
          />
        </section>
      </main>
    </div>
  );
};
