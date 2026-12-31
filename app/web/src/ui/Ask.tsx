import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  AttachmentPrimitive,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type AttachmentAdapter,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import { AnimatePresence, motion } from "motion/react";
import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ask, followup, isKeyRequired, suggest } from "../api";
import { openAuthModal, refreshAuth, useAuth } from "../lib/auth";
import { PANE_CLOSE, PANE_OPEN, POP, POP_BACK, reduced, Spring, spring, springSamples, STAGGER } from "../lib/motion";
import { smoothPath } from "../lib/shape";
import { fmt, saved, T } from "../lib/text";
import { cssPx } from "../lib/tokens";
import type { LiveQuestion, ResolvedCitation } from "../types";
import { dialog } from "./Dialog";
import { EdgeBlur } from "./Fade";
import { Icon } from "./Icon";
import { openMenu } from "./Menu";
import { Glass, MotionCard } from "./Glass";

/*
 * The question panel. assistant-ui (MIT, https://www.assistant-ui.com) runs the conversation: the thread,
 * the composer with its growing text box, pictures, suggestions, stop and answer-again. It brings no
 * styles; everything it draws is styled in styles.css like the rest of the app. The questions themselves
 * still go to our own server, which answers from the talk and points to the speaker's words.
 */

// The panel keeps the width it was last dragged to.
const width = saved.get<string>("askWidth", "");
if (width) document.documentElement.style.setProperty("--ask", width);

export interface Turn {
  id: string;
  question: string;
  answer: string;
  citations: ResolvedCitation[];
  state: "waiting" | "done" | "failed" | "stopped";
  /** Note blocks the question is about. */
  blocks?: string[];
  /** Pictures sent with the question (data: URLs), kept only while the page is open. */
  images?: string[];
  /** Pictures sent with a question saved earlier; only their number is kept. */
  imageCount?: number;
}

interface ChatSession {
  id: string;
  title: string;
  updatedAt: number;
  turns: Turn[];
}

interface TalkChats {
  activeId: string;
  sessions: ChatSession[];
}

// In-memory store per talk so images & active session survive closing/reopening the panel.
const memChats = new Map<string, TalkChats>();

function loadChats(talkId: string, old: LiveQuestion[]): TalkChats {
  const cached = memChats.get(talkId);
  let sessions: ChatSession[] = cached?.sessions ?? saved.get<ChatSession[]>(`ask.sessions.${talkId}`, []);
  // Normalize any interrupted "waiting" turns from a previous page reload.
  sessions = sessions.map((s) => ({
    ...s,
    turns: s.turns.map((t) => (t.state === "waiting" ? { ...t, state: t.answer ? "done" : "stopped" } : t)),
  }));

  // Ensure server-saved live questions are represented in history if not already present.
  if (old.length > 0) {
    const known = new Set(sessions.flatMap((s) => s.turns.map((t) => t.id)));
    const missing = old.filter((q) => !known.has(q.id));
    if (missing.length > 0) {
      const liveTurns: Turn[] = missing.map((q) => ({
        id: q.id,
        question: q.question,
        answer: q.answer,
        citations: q.citations,
        state: "done",
        blocks: q.blocks,
        imageCount: q.images,
      }));
      const liveSession = sessions.find((s) => s.id === "live");
      if (liveSession) {
        sessions = sessions.map((s) => (s.id === "live" ? { ...s, turns: [...s.turns, ...liveTurns] } : s));
      } else {
        sessions = [
          ...sessions,
          { id: "live", title: liveTurns[0].question, updatedAt: Date.now() - 1000, turns: liveTurns },
        ];
      }
    }
  }

  let activeId = cached?.activeId;
  if (!activeId || !sessions.some((s) => s.id === activeId)) {
    if (sessions.length > 0) {
      activeId = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
    } else {
      activeId = crypto.randomUUID();
      sessions = [{ id: activeId, title: "", updatedAt: Date.now(), turns: [] }];
    }
  }
  const store: TalkChats = { activeId, sessions };
  memChats.set(talkId, store);
  return store;
}

function persistChats(talkId: string, store: TalkChats) {
  memChats.set(talkId, store);
  // Strip raw image data URLs before persisting to localStorage to stay well under quota.
  const slim = store.sessions
    .filter((s) => s.turns.length > 0)
    .slice(0, 30)
    .map((s) => ({
      ...s,
      turns: s.turns.map(({ images, ...rest }) => ({
        ...rest,
        ...(images?.length ? { imageCount: images.length } : {}),
      })),
    }));
  try {
    saved.set(`ask.sessions.${talkId}`, slim);
  } catch {
    // Ignore storage quota errors cleanly.
  }
}

/** Sentence numbers such as [#12, #15] become the play buttons, and [@b4] becomes a link to the note. */
const link = (s: string) =>
  s
    .replace(/`(\[[#@][^\]`]*\])`/g, "$1")
    .replace(/\s*\[#[^\]]*\]?/g, "")
    // [@b4], and the forms models drift into: (@b-04), @b4.
    .replace(/\s*(?:\[@([\w-]+)\]|[（(]@([\w-]+)[）)]|@(b-?\d+)\b)/g, (_, a?: string, b?: string, c?: string) => ` [@](#blk-${(a ?? b ?? c)!.replace(/^b-?0*(\d+)$/, "b$1")})`)
    // The link goes after the sentence's full stop, so a stop never starts a line on its own.
    .replace(/( \[@\]\(#blk-[\w-]+\))([。，；！？.,;!?])/g, "$2$1");
/** Code blocks stay as they are, also while they are still being written. */
const prep = (s: string) => s.split(/(```[\s\S]*?(?:```|$))/).map((x, i) => (i % 2 ? x : link(x))).join("").trim();
const plain = (s: string) => prep(s).replace(/ \[@\]\(#blk-[\w-]+\)/g, "");

/** One button per place in the talk, not one per sentence. */
const places = (list: ResolvedCitation[]) =>
  [...list].sort((a, b) => a.startMs - b.startMs).filter((c, i, all) => !i || c.startMs - all[i - 1].startMs > 12_000).slice(0, 6);

/** Pictures are made smaller before they are sent: a photo of a slide does not need 12 megapixels. */
async function shrink(file: File): Promise<string> {
  const bmp = await createImageBitmap(file).catch(() => null);
  // A picture the browser cannot redraw is sent as it is.
  if (!bmp)
    return new Promise((ok, fail) => {
      const r = new FileReader();
      r.onload = () => ok(String(r.result));
      r.onerror = () => fail(r.error);
      r.readAsDataURL(file);
    });
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.86);
}

const pictures: AttachmentAdapter = {
  accept: "image/png,image/jpeg,image/webp,image/gif",
  async add({ file }) {
    return { id: crypto.randomUUID(), type: "image", name: file.name, contentType: file.type, file, status: { type: "requires-action", reason: "composer-send" } };
  },
  async send(a) {
    return { ...a, status: { type: "complete" }, content: [{ type: "image", image: await shrink(a.file) }] };
  },
  async remove() {},
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function sampleAt(curve: { points: number[]; duration: number }, ms: number) {
  if (ms <= 0) return curve.points[0];
  if (ms >= curve.duration) return 1;
  const f = (ms / curve.duration) * (curve.points.length - 1);
  const i = Math.floor(f);
  const a = curve.points[i];
  const b = curve.points[Math.min(i + 1, curve.points.length - 1)];
  return a + (b - a) * (f - i);
}

/**
 * Curved send animation for a user message bubble: travels from the composer input (or clicked suggestion)
 * along a gentle global-spring arc while keeping its exact continuous-curvature capsule/card shape
 * from frame 0 so the corners never flash or snap on landing.
 */
function flySentBubble(el: HTMLElement, from: DOMRect | null) {
  if (reduced()) return;
  const to = el.getBoundingClientRect();
  const dx = from ? from.left + from.width * 0.45 - (to.left + to.width * 0.5) : -36;
  const dy = from ? Math.max(40, from.top + from.height * 0.5 - (to.top + to.height * 0.5)) : 56;

  const yCurve = springSamples(["emphasis", { duration: 0.44, bounce: 0.06 }]);
  const xCurve = springSamples(["navigation", { duration: 0.38, bounce: 0 }]);
  const sCurve = springSamples(["control", { duration: 0.36, bounce: 0.04 }]);
  const duration = Math.max(yCurve.duration, xCurve.duration, sCurve.duration);
  const steps = Math.max(20, Math.round(duration / (1000 / 60)));

  // Gentle outward arc so the bubble sweeps naturally into the right-aligned message column.
  const arcX = clamp(Math.abs(dy) * 0.14, 10, 26) * (dx <= 0 ? 1 : -1);
  const frames: Keyframe[] = [];

  for (let i = 0; i <= steps; i++) {
    const ms = (i / steps) * duration;
    const vx = sampleAt(xCurve, ms);
    const vy = sampleAt(yCurve, ms);
    const vs = sampleAt(sCurve, ms);
    const u = clamp(vy, 0, 1);
    const belly = Math.sin(Math.PI * Math.pow(u, 0.85));

    const tx = dx * (1 - vx) + arcX * belly;
    const ty = dy * (1 - vy);
    const sc = 0.88 + 0.12 * vs;
    const op = clamp(0.35 + 0.65 * Math.min(1, (ms / duration) * 4.2), 0, 1);

    frames.push({
      translate: `${tx.toFixed(2)}px ${ty.toFixed(2)}px`,
      scale: `${sc.toFixed(4)}`,
      opacity: op.toFixed(3),
    });
  }

  const anim = el.animate(frames, { duration, easing: "linear" });
  anim.finished.catch(() => {});
}

interface Shared {
  turn: (id: string) => Turn | undefined;
  fresh: (id: string) => boolean;
  live: boolean;
  playing: string;
  play: (key: string, ms: number) => void;
  blockName: (id: string) => string | undefined;
  showBlock: (id: string) => void;
  recall: (turnId: string) => void;
  setLaunchFrom: (rect: DOMRect | null) => void;
  takeLaunchFrom: () => DOMRect | null;
}
const Ctx = createContext<Shared>(null!);
const useShared = () => useContext(Ctx);

const turnOf = (messageId: string) => messageId.replace(/:q$/, "");

/** A note block named in a question or an answer. Clicking it shows the block in the note. */
function BlockChip({ id, children }: { id: string; children?: ReactNode }) {
  const s = useShared();
  const name = s.blockName(id);
  if (!name) return null;
  return (
    <button type="button" className="bchip" title={T.showBlock} onClick={() => s.showBlock(id)}>
      <Icon n="text-quote" />
      {children ?? name}
    </button>
  );
}

function Mine() {
  const s = useShared();
  const id = turnOf(useAuiState(({ message }) => message.id));
  const t = s.turn(id);
  const bubble = useRef<HTMLDivElement>(null);
  const animated = useRef(false);
  const [multi, setMulti] = useState(false);

  useLayoutEffect(() => {
    const el = bubble.current;
    if (!el) return;
    const check = () => {
      const isMulti = el.offsetHeight > 48;
      // Apply the class synchronously before measuring/animating so the shape is final on frame 0.
      el.classList.toggle("multi", isMulti);
      setMulti(isMulti);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (!animated.current && t && s.fresh(id)) {
      animated.current = true;
      flySentBubble(el, s.takeLaunchFrom());
    }
    return () => ro.disconnect();
  }, [id, t?.question]);

  if (!t) return null;
  const fresh = s.fresh(id);
  return (
    <MessagePrimitive.Root className="turnq">
      {(!!t.blocks?.length || !!t.images?.length || !!t.imageCount) && (
        <motion.div className="with" initial={fresh ? { opacity: 0, y: 20 } : false} animate={{ opacity: 1, y: 0 }} transition={spring(POP)}>
          {t.blocks?.map((b) => <BlockChip key={b} id={b} />)}
          {t.images?.map((src, i) => <img key={i} src={src} alt="" />)}
          {!t.images?.length && !!t.imageCount && (
            <span className="bchip">
              <Icon n="image" />×{t.imageCount}
            </span>
          )}
        </motion.div>
      )}
      <div
        ref={bubble}
        className={`me ${multi ? "multi" : ""}`}
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu(e.clientX, e.clientY, [{ icon: "undo-2", label: T.recall, danger: true, run: () => s.recall(id) }]);
        }}
      >
        {t.question}
      </div>
      <div className="me-acts">
        <button
          type="button"
          className="round recall-btn"
          aria-label={T.recall}
          title={T.recall}
          onClick={() => s.recall(id)}
        >
          <Icon n="undo-2" />
        </button>
      </div>
    </MessagePrimitive.Root>
  );
}

/** Links to note blocks inside an answer, written by the model as [@b4]. */
function Link({ href, children }: { href?: string; children?: ReactNode }) {
  const s = useShared();
  if (!href?.startsWith("#blk-")) return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
  const id = href.slice(5);
  // Something that only looked like a block link stays as it was written.
  return s.blockName(id) ? <BlockChip id={id} /> : <>@{id}</>;
}

/**
 * Splits streaming text into fine-grained visual units (1 CJK character or short Latin runs) so many
 * characters transition simultaneously from blurred+transparent to crisp+opaque in a flowing wave.
 * Each unit uses its local index `key={i}` within its text node and computes its timing ONCE on mount,
 * so previously revealed characters never remount or flash when new tokens arrive.
 */
const UNIT_RE = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]|[^\s\u4e00-\u9fff]{1,3}\s*|\s+/g;

interface WaveState {
  batchAt: number;
  batchCount: number;
  rate: number;
}

const RevealCtx = createContext<React.RefObject<WaveState> | null>(null);

function RevealUnit({ text, wave }: { text: string; wave: React.RefObject<WaveState> }) {
  const style = useMemo(() => {
    const w = wave.current;
    const now = performance.now();
    // Group characters arriving in the same streaming tick into one staggered wave.
    if (now - w.batchAt > 24) {
      const dt = Math.max(24, now - w.batchAt);
      if (w.batchCount > 0) {
        const instRate = (w.batchCount / dt) * 1000;
        w.rate = w.rate * 0.65 + clamp(instRate, 10, 140) * 0.35;
      }
      w.batchAt = now;
      w.batchCount = 0;
    }
    const pos = w.batchCount++;
    const dur = clamp(Math.round(580 - w.rate * 1.9), 380, 580);
    const step = clamp(Math.round(18 - w.rate * 0.06), 10, 20);
    const delay = Math.min(200, pos * step);
    return { animationDuration: `${dur}ms`, animationDelay: `${delay}ms` };
  }, []);
  return (
    <span className="ai-ch" style={style}>
      {text}
    </span>
  );
}

function revealNodes(nodes: ReactNode, wave: React.RefObject<WaveState>): ReactNode {
  return Children.map(nodes, (child) => {
    if (typeof child === "string") {
      const units = child.match(UNIT_RE) ?? [child];
      return units.map((u, i) => <RevealUnit key={i} text={u} wave={wave} />);
    }
    if (isValidElement<{ children?: ReactNode }>(child) && child.props.children && child.type !== BlockChip && child.type !== Link && child.type !== "code") {
      return cloneElement(child, undefined, revealNodes(child.props.children, wave));
    }
    return child;
  });
}

function makeRevealTag<T extends keyof React.JSX.IntrinsicElements>(Tag: T) {
  return function RevealTag({ children, node: _node, ...rest }: any) {
    const wave = useContext(RevealCtx);
    const El = Tag as unknown as React.ComponentType<any>;
    return <El {...rest}>{wave ? revealNodes(children, wave) : children}</El>;
  };
}

const REVEAL_COMPONENTS = {
  a: Link,
  p: makeRevealTag("p"),
  li: makeRevealTag("li"),
  strong: makeRevealTag("strong"),
  em: makeRevealTag("em"),
  blockquote: makeRevealTag("blockquote"),
  h1: makeRevealTag("h1"),
  h2: makeRevealTag("h2"),
  h3: makeRevealTag("h3"),
  h4: makeRevealTag("h4"),
  td: makeRevealTag("td"),
  th: makeRevealTag("th"),
};

const AnswerText = () => <MarkdownTextPrimitive className="md" smooth={false} preprocess={prep} components={REVEAL_COMPONENTS} />;

function Answer() {
  const s = useShared();
  const id = useAuiState(({ message }) => message.id);
  const isLast = useAuiState(({ message }) => message.isLast);
  const t = s.turn(id);
  const [copied, setCopied] = useState(false);
  const streaming = t?.state === "waiting";
  const [revealOn, setRevealOn] = useState(() => !!streaming);
  const wave = useRef<WaveState>({ batchAt: performance.now(), batchCount: 0, rate: 30 });

  useEffect(() => {
    if (streaming) {
      setRevealOn(true);
      return;
    }
    if (!revealOn) return;
    // Keep the last wave of characters finishing smoothly before collapsing spans back to plain text.
    const timer = setTimeout(() => setRevealOn(false), 680);
    return () => clearTimeout(timer);
  }, [streaming, revealOn]);

  if (!t) return null;
  const fresh = s.fresh(id);
  return (
    <MessagePrimitive.Root className="ai">
      <RevealCtx.Provider value={revealOn ? wave : null}>
        <MessagePrimitive.Parts components={{ Text: AnswerText }} />
      </RevealCtx.Provider>
      {t.state === "waiting" && !prep(t.answer) && (
        <motion.p className="wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring("control", 0.15)}>
          <Icon n="loader-circle" />
          {T.looking}
        </motion.p>
      )}
      {t.state === "failed" && <p className="wait">{T.askFailed}</p>}
      {t.state === "stopped" && <p className="wait">{T.stopped}</p>}
      {t.state === "done" && t.citations.length > 0 && (
        <div className="cites">
          {places(t.citations).map((c, i) => {
            const key = t.id + c.sentenceId;
            return (
              <motion.button
                key={key}
                className={`pill ${s.playing === key ? "on" : ""}`}
                disabled={s.live}
                title={c.text}
                onClick={() => s.play(key, c.startMs)}
                initial={fresh ? { opacity: 0, y: 10 } : false}
                animate={{ opacity: 1, y: 0 }}
                transition={spring(POP, 0.08 + i * STAGGER)}
              >
                <Icon n="play" />
                {fmt(c.startMs)}
              </motion.button>
            );
          })}
        </div>
      )}
      <div className="acts-slot">
        {t.state !== "waiting" && (
          <ActionBarPrimitive.Root className={`acts ${isLast ? "keep" : ""}`}>
            {t.state === "done" && (
              <button
                type="button"
                className="round"
                aria-label={copied ? T.copied : T.copy}
                title={copied ? T.copied : T.copy}
                onClick={() => navigator.clipboard.writeText(plain(t.answer)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1400)))}
              >
                <Icon n={copied ? "check" : "copy"} />
              </button>
            )}
            <ActionBarPrimitive.Reload className={t.state === "done" ? "round" : "pill only"} aria-label={T.reanswer} title={T.reanswer}>
              <Icon n="rotate-ccw" />
              {t.state !== "done" && T.retry}
            </ActionBarPrimitive.Reload>
          </ActionBarPrimitive.Root>
        )}
      </div>
    </MessagePrimitive.Root>
  );
}

/** A picture waiting in the composer. */
function Thumb() {
  const file = useAuiState(({ attachment }) => attachment.file);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : ""), [file]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <AttachmentPrimitive.Root className="pic">
      {url && <img src={url} alt="" />}
      <AttachmentPrimitive.Remove className="x" aria-label={T.unquote} title={T.unquote}>
        <Icon n="x" />
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
}

function Composer(props: {
  quoted: string[];
  setQuoted: (f: (q: string[]) => string[]) => void;
  picking: boolean;
  onPick: (on: boolean) => void;
  prediction: string;
  onAcceptPrediction: (text: string) => void;
}) {
  const s = useShared();
  const running = useAuiState(({ thread }) => thread.isRunning);
  const pics = useAuiState(({ composer }) => composer.attachments.length);
  const draftText = useAuiState(({ composer }) => composer.text);
  const addPic = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [tall, setTall] = useState(false);

  const showGhost = !running && !draftText && !!props.prediction;

  // One line is a capsule; once the question wraps, the box becomes a card with continuous corners.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTall(el.offsetHeight > 60));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const captureOrigin = () => {
    const el = inputRef.current ?? box.current;
    if (el) s.setLaunchFrom(el.getBoundingClientRect());
  };

  const add = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.top - 6, [
      { icon: "text-quote", label: T.quoteNote, run: () => props.onPick(true) },
      { icon: "image-plus", label: T.addImage, run: () => addPic.current?.click() },
    ]);
  };
  return (
    <div className="composer">
      <EdgeBlur edge="low" />
      <AnimatePresence initial={false}>
        {props.picking && (
          <motion.div
            key="pick"
            className="pickbar"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0, transition: spring(POP) }}
            exit={{ opacity: 0, y: 10, transition: spring(POP_BACK) }}
          >
            <Icon n="mouse-pointer-click" />
            <span>{T.pickHint}</span>
            <b>{T.picked(props.quoted.length)}</b>
            <button type="button" className="pill only main" data-glass-host="" onClick={() => props.onPick(false)}>
              <Glass />
              {T.done}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <ComposerPrimitive.Root
        ref={box}
        className={`box ${tall || props.quoted.length || pics ? "tall" : ""}`}
        onSubmitCapture={captureOrigin}
      >
        {(props.quoted.length > 0 || pics > 0) && (
          <div className="with">
            <AnimatePresence initial={false}>
              {props.quoted.map((b) => (
                <motion.span key={b} className="bchip" initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }} transition={spring(POP)}>
                  <Icon n="text-quote" />
                  {s.blockName(b)}
                  <button type="button" aria-label={T.unquote} title={T.unquote} onClick={() => props.setQuoted((q) => q.filter((x) => x !== b))}>
                    <Icon n="x" />
                  </button>
                </motion.span>
              ))}
            </AnimatePresence>
            <ComposerPrimitive.Attachments components={{ Attachment: Thumb }} />
          </div>
        )}
        <div className="line">
          <button type="button" className="round plus" aria-label={T.add} title={T.add} onClick={add}>
            <Icon n="plus" />
          </button>
          <ComposerPrimitive.AddAttachment ref={addPic} hidden multiple />
          <div className="in-wrap">
            {showGhost && (
              <span className="ghost-hint" aria-hidden="true">
                <span className="ghost-text">{props.prediction}</span>
                <kbd className="tab-key">TAB</kbd>
              </span>
            )}
            <ComposerPrimitive.Input
              ref={inputRef}
              className="in"
              rows={1}
              maxRows={7}
              placeholder={showGhost ? "" : T.askHint}
              aria-label={T.askHint}
              submitMode="enter"
              autoFocus
              onKeyDownCapture={(e) => {
                if (e.key === "Tab" && showGhost && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  e.preventDefault();
                  props.onAcceptPrediction(props.prediction);
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) captureOrigin();
              }}
            />
          </div>
          {running ? (
            <ComposerPrimitive.Cancel className="round go" data-glass-host="" aria-label={T.stopAnswer} title={T.stopAnswer}>
              <Glass />
              <Icon n="square" />
            </ComposerPrimitive.Cancel>
          ) : (
            <ComposerPrimitive.Send className="round go" data-glass-host="" aria-label={T.send} title={T.send} onPointerDown={captureOrigin}>
              <Glass />
              <Icon n="arrow-up" />
            </ComposerPrimitive.Send>
          )}
        </div>
      </ComposerPrimitive.Root>
    </div>
  );
}

/** Suggestion button: continuous capsule while single-line, continuous-corner card once it wraps. */
function IdeaSuggestion({ prompt, onPointerDown }: { prompt: string; onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [multi, setMulti] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setMulti(el.offsetHeight > 52);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [prompt]);
  return (
    <ThreadPrimitive.Suggestion
      ref={ref}
      prompt={prompt}
      send
      className={`idea ${multi ? "multi" : ""}`}
      onPointerDown={onPointerDown}
    >
      {prompt}
      <Icon n="arrow-up-right" />
    </ThreadPrimitive.Suggestion>
  );
}

/** Dashed continuous-corner dropzone overlay drawn with an SVG stroke so dash width is exact everywhere. */
function DropVeil() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sw = cssPx("--stroke-dash", 2);
  const r = cssPx("--r-veil", 34);
  const half = sw / 2;
  const d = size.w > sw && size.h > sw ? smoothPath(half, half, size.w - sw, size.h - sw, Math.max(0, r - half)) : "";
  return (
    <motion.div
      ref={ref}
      className="drop-veil"
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1, transition: spring(POP) }}
      exit={{ opacity: 0, scale: 0.98, transition: spring(POP_BACK) }}
    >
      {d && (
        <svg className="drop-veil-stroke" viewBox={`0 0 ${size.w} ${size.h}`} aria-hidden="true">
          <path d={d} fill="none" stroke="var(--main)" strokeWidth={sw} strokeDasharray="8 6" strokeLinecap="round" />
        </svg>
      )}
      <Icon n="image-plus" />
      <span>{T.dropHere}</span>
    </motion.div>
  );
}

export function Ask(props: {
  talkId: string;
  live: boolean;
  now: () => number;
  old: LiveQuestion[];
  onPlay: (ms: number) => void;
  onClose: () => void;
  quoted: string[];
  setQuoted: (f: (q: string[]) => string[]) => void;
  picking: boolean;
  onPick: (on: boolean) => void;
  blockName: (id: string) => string | undefined;
  onShowBlock: (id: string) => void;
}) {
  const { talkId, live } = props;
  const auth = useAuth();
  const [chats, setChats] = useState<TalkChats>(() => loadChats(talkId, props.old));
  const [playing, setPlaying] = useState("");
  const [ideas, setIdeas] = useState<string[]>(live ? T.liveSuggest : []);
  const [histOpen, setHistOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [prediction, setPrediction] = useState("");
  const predCache = useRef(new Map<string, string>());

  const panelRef = useRef<HTMLElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const histRef = useRef<HTMLDivElement>(null);
  const dragDepth = useRef(0);
  const stop = useRef<AbortController | null>(null);
  const launchFrom = useRef<DOMRect | null>(null);

  const activeSession = chats.sessions.find((s) => s.id === chats.activeId) ?? chats.sessions[0];
  const all = activeSession?.turns ?? [];
  const byId = new Map(all.map((t) => [t.id, t]));
  const lastTurn = all.at(-1);

  // Predict one short follow-up question after an AI answer finishes, shown with a TAB badge in the composer.
  useEffect(() => {
    if (!lastTurn || lastTurn.state !== "done" || !lastTurn.answer) {
      setPrediction("");
      return;
    }
    const cached = predCache.current.get(lastTurn.id);
    if (cached !== undefined) {
      setPrediction(cached);
      return;
    }
    setPrediction("");
    const ctrl = new AbortController();
    followup(talkId, lastTurn.question, plain(lastTurn.answer), ctrl.signal).then((q) => {
      if (ctrl.signal.aborted) return;
      predCache.current.set(lastTurn.id, q);
      setPrediction(q);
    });
    return () => ctrl.abort();
  }, [talkId, lastTurn?.id, lastTurn?.state]);

  // Persist whenever sessions update.
  useEffect(() => {
    persistChats(talkId, chats);
  }, [talkId, chats]);

  // Close history popover on outside click or Escape.
  useEffect(() => {
    if (!histOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!histRef.current?.contains(e.target as Node)) setHistOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setHistOpen(false);
    };
    addEventListener("pointerdown", onDown, true);
    addEventListener("keydown", onKey);
    return () => {
      removeEventListener("pointerdown", onDown, true);
      removeEventListener("keydown", onKey);
    };
  }, [histOpen]);

  // Questions already there when the panel opens or when switching sessions do not move; new ones fly in.
  const first = useRef(new Set(all.map((t) => t.id)));
  useEffect(() => {
    if (!live) suggest(talkId).then(setIdeas);
  }, [talkId, live]);

  function updateSessionTurns(sessionId: string, updater: (turns: Turn[]) => Turn[]) {
    setChats((prev) => ({
      ...prev,
      sessions: prev.sessions.map((s) => {
        if (s.id !== sessionId) return s;
        const nextTurns = updater(s.turns);
        return {
          ...s,
          turns: nextTurns,
          title: s.title || nextTurns[0]?.question || "",
          updatedAt: Date.now(),
        };
      }),
    }));
  }

  function newChat() {
    stop.current?.abort();
    setHistOpen(false);
    if (all.length === 0) return;
    const nextId = crypto.randomUUID();
    first.current = new Set();
    setChats((prev) => ({
      activeId: nextId,
      sessions: [
        { id: nextId, title: "", updatedAt: Date.now(), turns: [] },
        ...prev.sessions.filter((s) => s.turns.length > 0),
      ],
    }));
  }

  function selectSession(sessionId: string) {
    stop.current?.abort();
    setHistOpen(false);
    const target = chats.sessions.find((s) => s.id === sessionId);
    if (!target) return;
    first.current = new Set(target.turns.map((t) => t.id));
    setChats((prev) => ({ ...prev, activeId: sessionId }));
  }

  function recallTurn(turnId: string) {
    const sessionId = activeSession.id;
    const idx = all.findIndex((t) => t.id === turnId);
    if (idx < 0) return;
    const afterCount = all.length - 1 - idx;
    dialog({
      icon: "triangle-alert",
      danger: true,
      title: T.recallTitle,
      text: T.recallText(afterCount),
      actions: [
        { label: T.cancel },
        {
          label: T.recallOk,
          run: () => {
            stop.current?.abort();
            setPrediction("");
            setChats((prev) => ({
              ...prev,
              sessions: prev.sessions.map((s) => {
                if (s.id !== sessionId) return s;
                const cut = s.turns.findIndex((t) => t.id === turnId);
                if (cut < 0) return s;
                const nextTurns = s.turns.slice(0, cut);
                return {
                  ...s,
                  turns: nextTurns,
                  title: nextTurns[0]?.question || "",
                  updatedAt: Date.now(),
                };
              }),
            }));
          },
        },
      ],
    });
  }

  async function send(question: string, extra: { blocks?: string[]; images?: string[] }, retryId?: string) {
    const sessionId = activeSession.id;
    const id = retryId ?? crypto.randomUUID();
    const change = (p: Partial<Turn>) => updateSessionTurns(sessionId, (t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));
    const before = all.filter((t) => t.state === "done" && t.id !== id).slice(-4);
    if (retryId) {
      change({ answer: "", citations: [], state: "waiting" });
    } else {
      updateSessionTurns(sessionId, (t) => [...t, { id, question, answer: "", citations: [], state: "waiting", ...extra }]);
    }
    const ctrl = new AbortController();
    stop.current = ctrl;
    let answer = "";
    try {
      const r = await ask(
        talkId,
        {
          question,
          saveLive: live,
          askedAtMs: Math.round(props.now()),
          history: before.map((t) => ({ question: t.question, answer: plain(t.answer), ...(t.blocks?.length ? { blocks: t.blocks } : {}) })),
          blocks: extra.blocks,
          images: extra.images,
        },
        (d) => change({ answer: (answer += d) }),
        ctrl.signal
      );
      change({ answer: r.answer, citations: r.citations, state: "done" });
      if (r.savedQuestion) {
        first.current.add(r.savedQuestion.id);
        updateSessionTurns(sessionId, (t) => t.map((x) => (x.id === id ? { ...x, id: r.savedQuestion!.id } : x)));
      }
    } catch (err) {
      if (isKeyRequired(err)) {
        void refreshAuth();
        change({ state: "stopped" });
        openAuthModal({ onReady: () => void send(question, extra, id) });
      } else {
        change({ state: ctrl.signal.aborted ? "stopped" : "failed" });
      }
    }
  }

  const messages = all.flatMap((t): ThreadMessageLike[] => [
    { id: `${t.id}:q`, role: "user", content: [{ type: "text", text: t.question }] },
    {
      id: t.id,
      role: "assistant",
      content: t.answer ? [{ type: "text", text: t.answer }] : [],
      status:
        t.state === "waiting"
          ? { type: "running" }
          : t.state === "done"
            ? { type: "complete", reason: "stop" }
            : { type: "incomplete", reason: t.state === "stopped" ? "cancelled" : "error" },
    },
  ]);

  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages,
    convertMessage: (m) => m,
    isRunning: all.some((t) => t.state === "waiting"),
    suggestions: ideas.map((prompt) => ({ prompt })),
    adapters: { attachments: pictures },
    onNew: async (m: AppendMessage) => {
      const text = m.content.map((p) => (p.type === "text" ? p.text : "")).join("\n").trim();
      const images = (m.attachments ?? []).flatMap((a) => a.content ?? []).flatMap((p) => (p.type === "image" ? [p.image] : []));
      const blocks = props.quoted;
      props.setQuoted(() => []);
      props.onPick(false);
      await send(text, { ...(blocks.length ? { blocks } : {}), ...(images.length ? { images } : {}) });
    },
    onCancel: async () => stop.current?.abort(),
    onReload: async (parentId) => {
      const t = parentId && byId.get(turnOf(parentId));
      if (t) await send(t.question, { blocks: t.blocks, images: t.images }, t.id);
    },
  });

  const shared: Shared = {
    turn: (id) => byId.get(id),
    fresh: (id) => !first.current.has(id),
    live,
    playing,
    play: (key, ms) => (setPlaying(key), props.onPlay(ms)),
    blockName: props.blockName,
    showBlock: props.onShowBlock,
    recall: recallTurn,
    setLaunchFrom: (rect) => (launchFrom.current = rect),
    takeLaunchFrom: () => {
      const r = launchFrom.current;
      launchFrom.current = null;
      return r;
    },
  };

  // The conversation runs under the composer and the top buttons, which sit on progressive blurs. Its bottom
  // padding follows the composer's height, so the last line can still scroll clear of it.
  useEffect(() => {
    const el = log.current;
    const composer = el?.parentElement?.querySelector<HTMLElement>(":scope > .composer");
    if (!el || !composer) return;
    const ro = new ResizeObserver(() => el.style.setProperty("--composer-h", `${composer.offsetHeight}px`));
    ro.observe(composer);
    return () => ro.disconnect();
  }, []);

  // Smooth spring-damped auto-scroll: when AI streaming wraps a new line, #log glides up smoothly
  // instead of snapping abruptly. Immediately yields if the user scrolls up manually.
  const stickBottom = useRef(true);
  const scrollSpring = useRef(new Spring(0, 0, ["layout", { duration: 0.34, bounce: 0 }]));
  const scrollRaf = useRef(0);
  const lastFrame = useRef(0);
  const programmatic = useRef(false);

  const nudgeScroll = (instant = false) => {
    const el = log.current;
    if (!el || !stickBottom.current) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    if (instant || reduced()) {
      cancelAnimationFrame(scrollRaf.current);
      scrollRaf.current = 0;
      programmatic.current = true;
      el.scrollTop = max;
      scrollSpring.current.set(max, true);
      requestAnimationFrame(() => (programmatic.current = false));
      return;
    }
    if (Math.abs(max - el.scrollTop) < 0.8 && !scrollRaf.current) return;
    if (!scrollRaf.current) {
      scrollSpring.current.set(el.scrollTop, true);
      lastFrame.current = performance.now();
    }
    scrollSpring.current.set(max);
    if (scrollRaf.current) return;
    const tick = (now: number) => {
      const box = log.current;
      if (!box || !stickBottom.current) {
        scrollRaf.current = 0;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame.current) / 1000));
      lastFrame.current = now;
      // Refresh target in case content grew mid-glide.
      const target = Math.max(0, box.scrollHeight - box.clientHeight);
      scrollSpring.current.set(target);
      const moving = scrollSpring.current.step(dt);
      programmatic.current = true;
      box.scrollTop = scrollSpring.current.value;
      if (moving) {
        scrollRaf.current = requestAnimationFrame(tick);
      } else {
        box.scrollTop = target;
        scrollRaf.current = 0;
        requestAnimationFrame(() => (programmatic.current = false));
      }
    };
    scrollRaf.current = requestAnimationFrame(tick);
  };

  useEffect(() => {
    const el = log.current;
    if (!el) return;
    const stopGlide = () => {
      cancelAnimationFrame(scrollRaf.current);
      scrollRaf.current = 0;
      programmatic.current = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) {
        stickBottom.current = false;
        stopGlide();
      }
    };
    const onScroll = () => {
      if (programmatic.current) return;
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
      stickBottom.current = gap < 28;
    };
    const mo = new MutationObserver(() => nudgeScroll(false));
    mo.observe(el, { childList: true, characterData: true, subtree: true });
    const ro = new ResizeObserver(() => nudgeScroll(false));
    ro.observe(el);
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      stopGlide();
      mo.disconnect();
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("scroll", onScroll);
    };
  }, []);

  // Keep wheel scrolling inside #ask from leaking to the background note when over non-scrollable areas or an un-overflowed chat log.
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const onPanelWheel = (e: WheelEvent) => {
      if (e.ctrlKey) return;
      let cur = e.target as HTMLElement | null;
      while (cur && cur !== panel) {
        const style = getComputedStyle(cur);
        const canScrollY = (style.overflowY === "auto" || style.overflowY === "scroll") && cur.scrollHeight > cur.clientHeight;
        const canScrollX = (style.overflowX === "auto" || style.overflowX === "scroll") && cur.scrollWidth > cur.clientWidth;
        if ((canScrollY && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) || (canScrollX && Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
          return;
        }
        cur = cur.parentElement;
      }
      e.preventDefault();
    };
    panel.addEventListener("wheel", onPanelWheel, { passive: false });
    return () => panel.removeEventListener("wheel", onPanelWheel);
  }, []);

  // Jump cleanly to the bottom when switching chat sessions.
  useLayoutEffect(() => {
    stickBottom.current = true;
    nudgeScroll(true);
  }, [activeSession.id]);

  // Smoothly follow whenever a new turn is added.
  useEffect(() => {
    if (all.length > 0) {
      stickBottom.current = true;
      nudgeScroll(false);
    }
  }, [all.length]);
  function resize(e: React.PointerEvent) {
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    grip.setPointerCapture(e.pointerId);
    document.body.classList.add("sizing");
    const move = (ev: PointerEvent) => {
      const w = Math.round(Math.max(340, Math.min(innerWidth * 0.62, innerWidth - ev.clientX)));
      document.documentElement.style.setProperty("--ask", `${w}px`);
      dispatchEvent(new Event("resize"));
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      document.body.classList.remove("sizing");
      saved.set("askWidth", document.documentElement.style.getPropertyValue("--ask"));
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
  }

  // Drag-and-drop images anywhere onto the Ask panel or composer.
  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes("Files");
  const onDragEnter = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (!hasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
    for (const f of files) {
      runtime.thread.composer.addAttachment(f).catch(() => {});
    }
  };

  const historyList = [...chats.sessions].filter((s) => s.turns.length > 0).sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <motion.aside
      id="ask"
      ref={panelRef}
      aria-label={T.ask}
      initial={{ x: "100%" }}
      animate={{ x: 0, transition: spring(PANE_OPEN) }}
      exit={{ x: "100%", transition: spring(PANE_CLOSE) }}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Drag the left edge to make the panel wider or narrower. */}
      <div className="askgrip" onPointerDown={resize} title={T.resize} />

      <EdgeBlur edge="top" className="ask-top" />
      <div className="ask-head">
        <button type="button" className="round" aria-label={T.newChat} title={T.newChat} disabled={all.length === 0} onClick={newChat}>
          <Icon n="square-pen" />
        </button>
        <div className="popwrap" ref={histRef}>
          <button
            type="button"
            className="round"
            aria-label={T.chatHistory}
            title={T.chatHistory}
            aria-expanded={histOpen}
            onClick={() => setHistOpen((v) => !v)}
          >
            <Icon n="ellipsis" />
          </button>
          <AnimatePresence>
            {histOpen && (
              <MotionCard
                className="hist-pop"
                initial={{ opacity: 0, scale: 0.92, y: -6 }}
                animate={{ opacity: 1, scale: 1, y: 0, transition: spring(POP) }}
                exit={{ opacity: 0, scale: 0.94, y: -4, transition: spring(POP_BACK) }}
              >
                <div className="hist-list">
                  {historyList.length === 0 ? (
                    <p className="hist-empty">{T.noHistory}</p>
                  ) : (
                    historyList.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className={`hist-item ${s.id === activeSession.id ? "on" : ""}`}
                        onClick={() => selectSession(s.id)}
                      >
                        <span className="hist-meta">
                          <span className="hist-title">{s.title || s.turns[0]?.question}</span>
                          <span className="hist-sub">{T.turnsCount(s.turns.length)}</span>
                        </span>
                        {s.id === activeSession.id && <Icon n="check" />}
                      </button>
                    ))
                  )}
                </div>
              </MotionCard>
            )}
          </AnimatePresence>
        </div>
        <button type="button" className="round close" aria-label={T.closeAsk} title={T.closeAsk} onClick={props.onClose}>
          <Icon n="x" />
        </button>
      </div>

      <AnimatePresence>
        {dragging && <DropVeil />}
      </AnimatePresence>

      <AssistantRuntimeProvider runtime={runtime}>
        <Ctx.Provider value={shared}>
          <ThreadPrimitive.Root className="thread">
            <ThreadPrimitive.Viewport id="log" ref={log} autoScroll={false} scrollToBottomOnRunStart={false} aria-live="polite">
              {auth?.cloudMode && (!auth.canUseAi || auth.fallbackWarning) && (
                <div className={`ask-notice ${auth.fallbackWarning ? "warn" : ""}`}>
                  <Icon n={auth.fallbackWarning ? "triangle-alert" : "key-round"} />
                  <span>{auth.fallbackWarning ? T.askFallbackBanner : T.askLockedBanner}</span>
                  <button type="button" className="chip small" onClick={() => openAuthModal()}>
                    {auth.canUseAi ? T.authSettingManage : T.authBtnLocked}
                  </button>
                </div>
              )}
              <ThreadPrimitive.Empty>
                <div className="hello">
                  <motion.p initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring(POP, 0.12)}>
                    {live ? T.askLiveIntro : T.askIntro}
                  </motion.p>
                  {ideas.length > 0 && (
                    <div className="ideas">
                      <motion.span className="label" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring(POP, 0.18)}>
                        {T.askTry}
                      </motion.span>
                      {ideas.map((q, i) => (
                        <motion.div key={q} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={spring(POP, 0.22 + i * STAGGER)}>
                          <IdeaSuggestion prompt={q} onPointerDown={(e) => (launchFrom.current = e.currentTarget.getBoundingClientRect())} />
                        </motion.div>
                      ))}
                    </div>
                  )}
                </div>
              </ThreadPrimitive.Empty>
              <ThreadPrimitive.Messages components={{ UserMessage: Mine, AssistantMessage: Answer }} />
            </ThreadPrimitive.Viewport>
            <Composer
              quoted={props.quoted}
              setQuoted={props.setQuoted}
              picking={props.picking}
              onPick={props.onPick}
              prediction={prediction}
              onAcceptPrediction={(text) => runtime.thread.composer.setText(text)}
            />
          </ThreadPrimitive.Root>
        </Ctx.Provider>
      </AssistantRuntimeProvider>
    </motion.aside>
  );
}
