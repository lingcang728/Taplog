import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./intelligent-ui/intelligent-ui.css";
import "./preview.css";
import { IntelligentBlock } from "./intelligent-ui/IntelligentBlock";
import type { NoteBlock, NoteDocument, TalkPalette } from "./types";
import noteJson from "../../../skills/intelligent-ui-lecture-note/examples/red-black-tree/note.final.json";
import transcriptMd from "../../../skills/intelligent-ui-lecture-note/examples/red-black-tree/transcript.md?raw";

const note = noteJson as unknown as NoteDocument;

type Mode = "real" | "live" | "final";

function paletteStyle(p: TalkPalette | undefined): CSSProperties | undefined {
  if (!p) return undefined;
  return {
    "--theme": p.theme,
    "--theme-soft": p.themeSoft,
    "--c1": p.c1,
    "--c1-soft": p.c1Soft,
    "--c2": p.c2,
    "--c2-soft": p.c2Soft,
    "--c3": p.c3,
    "--c3-soft": p.c3Soft,
  } as CSSProperties;
}

/* ----------------------------------------------------------------------------
 * Simulated live-talk demo for the worked example (red-black tree)
 * ------------------------------------------------------------------------- */

interface Sentence {
  id: number;
  text: string;
}

const sentences: Sentence[] = [...transcriptMd.matchAll(/^#(\d+)\s+(.*)$/gm)].map((m) => ({
  id: Number(m[1]),
  text: m[2],
}));

const SPEECH_START = 600;
const SPEECH_STEP = 1100;
const sentenceAt = (id: number) => SPEECH_START + (id - 1) * SPEECH_STEP;

interface LivePlan {
  block: NoteBlock;
  main: string;
  mainStart: number;
  mainEnd: number;
  tail?: string;
  tailStart?: number;
  tailEnd?: number;
}

function buildPlans(): LivePlan[] {
  const byId = new Map(note.blocks.map((b) => [b.id, b]));
  const plans: LivePlan[] = [];

  const b1 = byId.get("b1");
  if (b1?.ui) {
    plans.push({ block: b1, main: b1.ui, mainStart: sentenceAt(2), mainEnd: sentenceAt(2) + 3000 });
  }
  const b2 = byId.get("b2");
  if (b2?.ui) {
    plans.push({ block: b2, main: b2.ui, mainStart: sentenceAt(4), mainEnd: sentenceAt(4) + 3600 });
  }
  const b3 = byId.get("b3");
  if (b3?.ui) {
    const cut = b3.ui.indexOf('<Card tone="caveat"');
    const main = cut > 0 ? b3.ui.slice(0, cut) : b3.ui;
    const tail = cut > 0 ? b3.ui.slice(cut) : undefined;
    plans.push({
      block: b3,
      main,
      mainStart: sentenceAt(7),
      mainEnd: sentenceAt(7) + 6000,
      tail,
      tailStart: tail ? sentenceAt(18) : undefined,
      tailEnd: tail ? sentenceAt(18) + 2000 : undefined,
    });
  }
  const b4 = byId.get("b4");
  if (b4?.ui) {
    const b3Plan = plans.find((p) => p.block.id === "b3");
    const start = Math.max(sentenceAt(12), b3Plan ? b3Plan.mainEnd + 80 : 0);
    plans.push({ block: b4, main: b4.ui, mainStart: start, mainEnd: start + 1900 });
  }
  return plans;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

function sliceAt(text: string, start: number, end: number, t: number): number {
  if (t <= start) return 0;
  if (t >= end) return text.length;
  return Math.floor(text.length * clamp01((t - start) / (end - start)));
}

function liveStateOf(p: LivePlan, t: number) {
  const started = t >= p.mainStart;
  const mainPos = started ? sliceAt(p.main, p.mainStart, p.mainEnd, t) : 0;
  const tailPos = p.tail && p.tailStart !== undefined && p.tailEnd !== undefined ? sliceAt(p.tail, p.tailStart, p.tailEnd, t) : 0;
  const total = p.main.length + (p.tail?.length ?? 0);
  const chars = mainPos + tailPos;
  const source = started ? p.main.slice(0, mainPos) + (tailPos > 0 ? p.tail!.slice(0, tailPos) : "") : "";
  const mainDone = started && mainPos >= p.main.length;
  const tailActive = !!p.tail && p.tailStart !== undefined && t >= p.tailStart;
  const tailDone = !p.tail || (p.tailEnd !== undefined && tailPos >= p.tail.length);
  return {
    started,
    source,
    chars,
    total,
    writing: started && (!mainDone || (tailActive && !tailDone)),
  };
}

const fmtChars = (n: number) => Math.round(n).toLocaleString("en-US");

const StreamingBlock = memo(function StreamingBlock({
  id,
  title,
  source,
  writing,
  chars,
  total,
}: {
  id: string;
  title: string;
  source: string;
  writing: boolean;
  chars: number;
  total: number;
}) {
  return (
    <div className="blk pv-live-block" data-b={id}>
      <div className="pv-block-head">
        <h3>{title}</h3>
        {writing ? (
          <span className="pv-writing">
            <span className="pv-writing-dot" aria-hidden="true" />
            正在画界面 · {fmtChars(chars)} / {fmtChars(total)} 字符
          </span>
        ) : null}
      </div>
      {source ? (
        <div className="body iu-body">
          <IntelligentBlock blockId={`live-${id}`} source={source} />
        </div>
      ) : (
        <div className="pv-block-skeleton" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
      )}
    </div>
  );
});

function ModeTabs({
  mode,
  hasReal,
  onMode,
}: {
  mode: Mode;
  hasReal: boolean;
  onMode: (mode: Mode) => void;
}) {
  return (
    <div className="pv-switch" role="tablist" aria-label="页面模式">
      {hasReal && (
        <button type="button" role="tab" aria-selected={mode === "real"} className={mode === "real" ? "on" : ""} onClick={() => onMode("real")}>
          真实录音
        </button>
      )}
      <button type="button" role="tab" aria-selected={mode === "live"} className={mode === "live" ? "on" : ""} onClick={() => onMode("live")}>
        直播演示
      </button>
      <button type="button" role="tab" aria-selected={mode === "final"} className={mode === "final" ? "on" : ""} onClick={() => onMode("final")}>
        完整笔记
      </button>
    </div>
  );
}

function LivePreview({
  colors,
  onMode,
  hasReal,
}: {
  colors?: CSSProperties;
  onMode: (mode: Mode) => void;
  hasReal: boolean;
}) {
  const plans = useMemo(buildPlans, []);
  const plansByBlock = useMemo(() => new Map(plans.map((p) => [p.block.id, p])), [plans]);
  const lastEnd = useMemo(() => {
    const ends = plans.map((p) => (p.tail && p.tailEnd !== undefined ? Math.max(p.mainEnd, p.tailEnd) : p.mainEnd));
    return Math.max(sentenceAt(sentences[sentences.length - 1]?.id ?? 1) + 900, ...ends, 1000);
  }, [plans]);

  const [elapsed, setElapsed] = useState(0);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const elapsedRef = useRef(0);
  const speedRef = useRef(1);
  speedRef.current = speed;

  const speechRef = useRef<HTMLDivElement>(null);
  const noteScrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    if (!running) return;
    let last = performance.now();
    const iv = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(200, now - last) * speedRef.current;
      last = now;
      elapsedRef.current = Math.min(lastEnd, elapsedRef.current + dt);
      setElapsed(elapsedRef.current);
      if (elapsedRef.current >= lastEnd) setRunning(false);
    }, 45);
    return () => clearInterval(iv);
  }, [running, lastEnd]);

  const replay = useCallback(() => {
    elapsedRef.current = 0;
    setElapsed(0);
    stickRef.current = true;
    setRunning(true);
  }, []);

  const t = elapsed;
  const heard = sentences.filter((s) => t >= sentenceAt(s.id));
  const heardCount = heard.length;
  const latestId = heardCount ? heard[heardCount - 1].id : 0;
  const anyStarted = plans.length > 0 && t >= plans[0].mainStart;
  const writing = plans.map((p) => ({ plan: p, st: liveStateOf(p, t) })).filter((x) => x.st.writing);
  const activeWrite = writing[writing.length - 1]?.plan;

  let statusClass = "is-listening";
  let statusText = "正在听讲者说话…";
  if (t >= lastEnd) {
    statusClass = "is-done";
    statusText = "全部生成完成 · 可继续交互";
  } else if (activeWrite) {
    statusClass = "is-writing";
    statusText = `正在画「${activeWrite.block.title}」…`;
  } else if (heardCount > 0) {
    statusText = "正在听，等下一段话…";
  }

  useEffect(() => {
    const el = speechRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [heardCount]);

  useEffect(() => {
    const el = noteScrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [t]);

  return (
    <div className="pv-live-page">
      <header className="pv-live-head">
        <div className="pv-live-heading">
          <div className="pv-eyebrow">Intelligent UI · 从说话开始，界面边听边长</div>
          <h1>{note.title}</h1>
        </div>
        <div className="pv-live-tools">
          <ModeTabs mode="live" hasReal={hasReal} onMode={onMode} />
          <div className="pv-live-actions">
            <button type="button" className="pv-btn" onClick={() => setRunning((r) => !r)} disabled={t >= lastEnd}>
              {running ? "暂停" : "继续"}
            </button>
            <button type="button" className="pv-btn" onClick={replay}>
              重播
            </button>
            <div className="pv-speed" role="group" aria-label="演示速度">
              {[1, 2, 4].map((v) => (
                <button key={v} type="button" className={speed === v ? "on" : ""} aria-pressed={speed === v} onClick={() => setSpeed(v)}>
                  {v}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <div className="pv-live-grid">
        <aside className="pv-speech" aria-label="模拟现场语音转写">
          <div className="pv-speech-head">
            <span className={`pv-wave${running ? "" : " is-paused"}`} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="pv-speech-title">现场语音（模拟）</span>
            <span className="pv-speech-count">
              {heardCount} / {sentences.length} 句
            </span>
          </div>
          <div className="pv-sentences" ref={speechRef}>
            {heard.map((s) => (
              <div key={s.id} className={`pv-sentence${s.id === latestId ? " is-latest" : ""}`}>
                <span className="pv-sid">#{s.id}</span>
                <span>{s.text}</span>
              </div>
            ))}
            {!heard.length && <div className="pv-empty">等待讲者开口…</div>}
          </div>
          <div className="pv-speech-foot">
            <span>{running ? "正在听写…" : t >= lastEnd ? "听写结束" : "已暂停"}</span>
            <span>示例节选 · 每句 1.1s</span>
          </div>
        </aside>

        <section className="pv-live-stage" aria-label="Agent 边听边生成的界面">
          <div className="pv-status-row">
            <span className={`pv-status ${statusClass}`}>
              <i aria-hidden="true" />
              {statusText}
            </span>
            <span className="pv-live-tip">生成中也可以直接点按钮 / 下一步：后续源码继续到达时，状态不会被冲掉。</span>
          </div>
          <div
            className="pv-live-note-scroll"
            ref={noteScrollRef}
            onScroll={() => {
              const el = noteScrollRef.current;
              if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            }}
          >
            {!anyStarted ? (
              <div className="pv-waiting">
                <span className="pv-waiting-dot" aria-hidden="true" />
                <p>正在听讲者说话…</p>
                <span>听到第二句后，Agent 就会开始画第一块界面。</span>
              </div>
            ) : (
              <article className="notebody pv-note pv-live-note" style={colors}>
                {note.sections.map((s) => {
                  const blocks = note.blocks.filter((b) => b.section === s.id);
                  const startedBlocks = blocks.filter((b) => {
                    const plan = plansByBlock.get(b.id);
                    return plan && t >= plan.mainStart;
                  });
                  if (!startedBlocks.length) return null;
                  return (
                    <section key={s.id} className={`part sec-${s.id}`} data-sec={s.id}>
                      <h2>{s.title}</h2>
                      {startedBlocks.map((b) => {
                        const plan = plansByBlock.get(b.id)!;
                        const st = liveStateOf(plan, t);
                        return (
                          <StreamingBlock
                            key={b.id}
                            id={b.id}
                            title={b.title}
                            source={st.source}
                            writing={st.writing}
                            chars={st.chars}
                            total={st.total}
                          />
                        );
                      })}
                    </section>
                  );
                })}
                {t >= lastEnd ? (
                  <div className="pv-done">
                    演示完成：从一句话到一块可交互界面，整个过程中界面由真实编译器、沙箱运行时和 React 原语逐帧长出来。可以直接继续点滑块/按钮，或切到「完整笔记」看终稿与文字纪要。
                  </div>
                ) : null}
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Real recording test: 60 s VioRelay clip, local Cohere Transcribe 2.0 output
 * with real word timestamps, and UI blocks streamed from the actual audio time.
 * Local data lives in gitignored app/data/real-test/ (served at /real-test/*).
 * ------------------------------------------------------------------------- */

interface RealSpeechLine {
  id: number;
  start_ms: number;
  end_ms: number;
  text: string;
}

interface RealBlock {
  id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  ui: string;
}

interface RealSession {
  title: string;
  subtitle?: string;
  audio: string;
  duration_ms: number;
  palette?: TalkPalette;
  speech: RealSpeechLine[];
  blocks: RealBlock[];
}

function fmtClock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function realBlockState(b: RealBlock, t: number) {
  const started = t >= b.start_ms;
  const p = started ? clamp01((t - b.start_ms) / Math.max(1, b.end_ms - b.start_ms)) : 0;
  const pos = started ? Math.floor(b.ui.length * p) : 0;
  return {
    started,
    source: started ? b.ui.slice(0, pos) : "",
    writing: started && t < b.end_ms,
    chars: pos,
    total: b.ui.length,
  };
}

function RealPreview({ session, onMode, hasReal }: { session: RealSession; onMode: (mode: Mode) => void; hasReal: boolean }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [audioError, setAudioError] = useState<string | null>(null);
  const speedRef = useRef(1);
  speedRef.current = speed;
  const speechRef = useRef<HTMLDivElement>(null);
  const noteScrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const durationMs = session.duration_ms;
  const lastEnd = useMemo(
    () => Math.max(1000, ...session.blocks.map((b) => b.end_ms)),
    [session.blocks]
  );
  const colors = paletteStyle(session.palette);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = 0;
    const tick = (ts: number) => {
      if (ts - last >= 45) {
        last = ts;
        const a = audioRef.current;
        if (a) setCurrentMs(Math.min(durationMs, a.currentTime * 1000));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, durationMs]);

  const playAudio = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    setAudioError(null);
    a.playbackRate = speedRef.current;
    a.play().then(() => setPlaying(true)).catch((err) => {
      setAudioError(String((err && err.message) || err));
      setPlaying(false);
    });
  }, []);

  const togglePlay = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    if (a.paused) {
      if (a.currentTime * 1000 >= durationMs - 100) {
        a.currentTime = 0;
        setCurrentMs(0);
      }
      playAudio();
    } else {
      a.pause();
      setPlaying(false);
    }
  }, [durationMs, playAudio]);

  const replay = useCallback(() => {
    const a = audioRef.current;
    if (!a) return;
    a.currentTime = 0;
    setCurrentMs(0);
    stickRef.current = true;
    playAudio();
  }, [playAudio]);

  const changeSpeed = (v: number) => {
    setSpeed(v);
    speedRef.current = v;
    if (audioRef.current) audioRef.current.playbackRate = v;
  };

  const t = currentMs;
  const heard = session.speech.filter((l) => t >= l.start_ms);
  const heardCount = heard.length;
  const latestId = heardCount ? heard[heardCount - 1].id : 0;
  const startedBlocks = session.blocks.filter((b) => t >= b.start_ms);
  const anyStarted = startedBlocks.length > 0;
  const writing = session.blocks.map((b) => ({ b, st: realBlockState(b, t) })).filter((x) => x.st.writing);
  const activeWrite = writing[writing.length - 1]?.b;
  const blockDone = t >= lastEnd;
  const audioDone = t >= durationMs - 80;

  let statusClass = "is-listening";
  let statusText = "等待播放真实录音";
  if (blockDone) {
    statusClass = "is-done";
    statusText = audioDone ? "全部完成 · 可以继续交互" : "界面生成完成 · 录音仍在继续";
  } else if (activeWrite) {
    statusClass = "is-writing";
    statusText = `正在画「${activeWrite.title}」…`;
  } else if (playing) {
    statusText = "正在听写真实录音…";
  } else if (t > 0) {
    statusText = "已暂停";
  }

  useEffect(() => {
    const el = speechRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [heardCount]);

  useEffect(() => {
    const el = noteScrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [t]);

  const pct = durationMs ? Math.min(100, (t / durationMs) * 100) : 0;
  const playLabel = playing ? "暂停录音" : audioDone ? "重播录音" : t > 0 ? "继续播放" : "▶ 播放录音";

  return (
    <div className="pv-live-page">
      <audio
        ref={audioRef}
        src={session.audio}
        preload="auto"
        style={{ display: "none" }}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setCurrentMs(durationMs);
        }}
        onError={() => setAudioError("找不到本地测试音频 /real-test/clip-60s.ogg")}
      />
      <header className="pv-live-head">
        <div className="pv-live-heading">
          <div className="pv-eyebrow">Intelligent UI · 真实录音测试 · 本地 Cohere Transcribe 2.0</div>
          <h1>{session.title}</h1>
          {session.subtitle && <p className="pv-real-sub">{session.subtitle}</p>}
        </div>
        <div className="pv-live-tools">
          <ModeTabs mode="real" hasReal={hasReal} onMode={onMode} />
          <div className="pv-live-actions">
            <button type="button" className="pv-btn pv-btn-primary" onClick={togglePlay}>
              {playLabel}
            </button>
            <button type="button" className="pv-btn" onClick={replay}>
              从头重播
            </button>
            <div className="pv-speed" role="group" aria-label="播放速度">
              {[1, 1.5, 2].map((v) => (
                <button key={v} type="button" className={speed === v ? "on" : ""} aria-pressed={speed === v} onClick={() => changeSpeed(v)}>
                  {v}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <div className="pv-live-grid">
        <aside className="pv-speech" aria-label="真实录音的本地语音转写">
          <div className="pv-speech-head">
            <span className={`pv-wave${playing ? "" : " is-paused"}`} aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <span className="pv-speech-title">现场语音 · Cohere 2.0</span>
            <span className="pv-speech-count">
              {heardCount} / {session.speech.length} 句
            </span>
          </div>
          <div className="pv-sentences" ref={speechRef}>
            {heard.map((l) => (
              <div key={l.id} className={`pv-sentence${l.id === latestId ? " is-latest" : ""}`} title={`${(l.start_ms / 1000).toFixed(1)}s - ${(l.end_ms / 1000).toFixed(1)}s`}>
                <span className="pv-sid">#{l.id}</span>
                <span>{l.text}</span>
              </div>
            ))}
            {!heard.length && (
              <div className="pv-empty">
                {playing ? "正在听写…" : "点击右上角「播放录音」开始"}
              </div>
            )}
          </div>
          <div className="pv-speech-foot">
            <span>本机 GPU · 原样转写</span>
            <span>60 秒真实录音</span>
          </div>
        </aside>

        <section className="pv-live-stage" aria-label="根据真实录音边听边生成的界面">
          <div className="pv-status-row">
            <span className={`pv-status ${statusClass}`}>
              <i aria-hidden="true" />
              {statusText}
            </span>
            <div className="pv-audio-meter" aria-label="录音进度">
              <div className="pv-track">
                <i style={{ width: `${pct}%` }} />
              </div>
              <span className="pv-audio-time">
                {fmtClock(t)} / {fmtClock(durationMs)}
              </span>
            </div>
          </div>
          {audioError ? <div className="pv-audio-error" role="alert">{audioError}</div> : null}
          <div
            className="pv-live-note-scroll"
            ref={noteScrollRef}
            onScroll={() => {
              const el = noteScrollRef.current;
              if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
            }}
          >
            {!anyStarted ? (
              <div className="pv-waiting">
                <span className="pv-waiting-dot" aria-hidden="true" />
                <p>{playing ? "正在听写真实录音…" : "点击「▶ 播放录音」开始"}</p>
                <span>左边是按真实词级时间戳回放的本地 Cohere 转写；听到第 3 句「感到紧张」时，Agent 就会开始画第一块界面。</span>
              </div>
            ) : (
              <article className="notebody pv-note pv-live-note" style={colors}>
                {session.blocks.map((b) => {
                  const st = realBlockState(b, t);
                  if (!st.started) return null;
                  return (
                    <StreamingBlock
                      key={b.id}
                      id={`real-${b.id}`}
                      title={b.title}
                      source={st.source}
                      writing={st.writing}
                      chars={st.chars}
                      total={st.total}
                    />
                  );
                })}
                {blockDone ? (
                  <div className="pv-done">
                    这块界面是按 60 秒真实录音的播放进度逐字生成的：转写来自本机 Cohere Transcribe 2.0，时间戳为词级对齐，界面由真实编译器 + 沙箱运行时 + React 原语逐步画出。可以直接拖动滑块 / 点按钮继续体验。
                  </div>
                ) : null}
              </article>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------------------
 * Final note view
 * ------------------------------------------------------------------------- */

function plainItem(p: unknown): { text: string } {
  return typeof p === "string" ? { text: p } : { text: String((p as { text?: unknown })?.text ?? "") };
}

function FinalPreview({
  colors,
  onMode,
  hasReal,
}: {
  colors?: CSSProperties;
  onMode: (mode: Mode) => void;
  hasReal: boolean;
}) {
  const [text, setText] = useState(false);
  return (
    <div className="pv-page">
      <header className="pv-head">
        <div className="pv-topline">
          <div className="pv-eyebrow">Intelligent UI · 讲座笔记预览</div>
          <ModeTabs mode="final" hasReal={hasReal} onMode={onMode} />
        </div>
        <h1>{note.title}</h1>
        {note.lead && <p className="pv-lead">{note.lead}</p>}
        <div className="pv-subtools">
          <div className="pv-switch" role="tablist" aria-label="笔记视图">
            <button type="button" role="tab" aria-selected={!text} className={!text ? "on" : ""} onClick={() => setText(false)}>
              图文版
            </button>
            <button type="button" role="tab" aria-selected={text} className={text ? "on" : ""} onClick={() => setText(true)}>
              文字纪要
            </button>
          </div>
        </div>
        <p className="pv-hint">
          轻量预览：只加载 Intelligent UI 原语，不加载主应用的液玻璃 / WebGL / 缩略图。原笔记的右键听原声与时间轴在完整笔记页里。
        </p>
      </header>

      <article className="notebody pv-note" style={colors}>
        {note.sections.map((s) => {
          const blocks = note.blocks.filter((b) => b.section === s.id);
          return (
            <section key={s.id} className={`part sec-${s.id}`} data-sec={s.id}>
              <h2>{s.title}</h2>
              {blocks.map((b) => (
                <div key={b.id} className="blk" data-b={b.id}>
                  <h3>{b.title}</h3>
                  {text || !b.ui ? (
                    <ul className="plain">
                      {b.plain.map((item, i) => (
                        <li key={i}>{plainItem(item).text}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="body iu-body">
                      <IntelligentBlock blockId={b.id} source={b.ui} />
                    </div>
                  )}
                </div>
              ))}
            </section>
          );
        })}
      </article>
    </div>
  );
}

function Preview() {
  const [session, setSession] = useState<RealSession | null | undefined>(undefined);
  const [mode, setMode] = useState<Mode | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/real-test/session.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        setSession(d && Array.isArray(d.blocks) && Array.isArray(d.speech) ? (d as RealSession) : null);
      })
      .catch(() => {
        if (alive) setSession(null);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (session === undefined) return <div className="pv-loading">正在加载预览…</div>;

  const hasReal = !!session;
  const active: Mode = mode && (mode !== "real" || hasReal) ? mode : hasReal ? "real" : "live";
  const colors = paletteStyle(active === "real" && session ? session.palette ?? note.palette : note.palette);

  if (active === "real" && session) {
    return <RealPreview session={session} onMode={setMode} hasReal={hasReal} />;
  }
  if (active === "live") return <LivePreview colors={colors} onMode={setMode} hasReal={hasReal} />;
  return <FinalPreview colors={colors} onMode={setMode} hasReal={hasReal} />;
}

createRoot(document.getElementById("preview-root")!).render(<Preview />);
