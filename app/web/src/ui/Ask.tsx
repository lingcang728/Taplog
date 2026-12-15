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
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ask, suggest } from "../api";
import { PANE_CLOSE, PANE_OPEN, POP, POP_BACK, spring, STAGGER } from "../lib/motion";
import { fmt, saved, T } from "../lib/text";
import type { LiveQuestion, ResolvedCitation } from "../types";
import { useFade } from "./Fade";
import { Icon } from "./Icon";
import { openMenu } from "./Menu";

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

/** Sentence numbers such as [#12, #15] become the play buttons, and [@b4] becomes a link to the note. */
const prep = (s: string) =>
  s
    .replace(/\s*\[#[^\]]*\]?/g, "")
    // [@b4], and the forms models drift into: (@b-04), @b4.
    .replace(/\s*(?:\[@([\w-]+)\]|[（(]@([\w-]+)[）)]|@(b-?\d+)\b)/g, (_, a?: string, b?: string, c?: string) => ` [@](#blk-${(a ?? b ?? c)!.replace(/^b-?0*(\d+)$/, "b$1")})`)
    // The link goes after the sentence's full stop, so a stop never starts a line on its own.
    .replace(/( \[@\]\(#blk-[\w-]+\))([。，；！？.,;!?])/g, "$2$1")
    .replace(/\s*`\s*`/g, "")
    .trim();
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

interface Shared {
  turn: (id: string) => Turn | undefined;
  fresh: (id: string) => boolean;
  live: boolean;
  playing: string;
  play: (key: string, ms: number) => void;
  blockName: (id: string) => string | undefined;
  showBlock: (id: string) => void;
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
  if (!t) return null;
  const fresh = s.fresh(id);
  return (
    <MessagePrimitive.Root className="turnq">
      {(!!t.blocks?.length || !!t.images?.length || !!t.imageCount) && (
        <motion.div className="with" initial={fresh ? { opacity: 0, y: 24 } : false} animate={{ opacity: 1, y: 0 }} transition={spring(POP)}>
          {t.blocks?.map((b) => <BlockChip key={b} id={b} />)}
          {t.images?.map((src, i) => <img key={i} src={src} alt="" />)}
          {!t.images?.length && !!t.imageCount && (
            <span className="bchip">
              <Icon n="image" />×{t.imageCount}
            </span>
          )}
        </motion.div>
      )}
      <motion.div
        className="me"
        // A sent question rises from the box as a short capsule and opens to its full width.
        initial={fresh ? { opacity: 0, y: 36, clipPath: "inset(0 0 0 65% round 28px)" } : false}
        animate={{ opacity: 1, y: 0, clipPath: "inset(0 0 0 0% round 0px)" }}
        transition={spring(POP)}
      >
        {t.question}
      </motion.div>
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

const AnswerText = () => <MarkdownTextPrimitive className="md" smooth preprocess={prep} components={{ a: Link }} />;

function Answer() {
  const s = useShared();
  const id = useAuiState(({ message }) => message.id);
  const t = s.turn(id);
  const [copied, setCopied] = useState(false);
  if (!t) return null;
  const fresh = s.fresh(id);
  return (
    <MessagePrimitive.Root className="ai">
      <MessagePrimitive.Parts components={{ Text: AnswerText }} />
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
      {t.state !== "waiting" && (
        <ActionBarPrimitive.Root className="acts" hideWhenRunning autohide="not-last">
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

function Composer(props: { quoted: string[]; setQuoted: (f: (q: string[]) => string[]) => void; picking: boolean; onPick: (on: boolean) => void }) {
  const s = useShared();
  const running = useAuiState(({ thread }) => thread.isRunning);
  const pics = useAuiState(({ composer }) => composer.attachments.length);
  const addPic = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLFormElement>(null);
  const [tall, setTall] = useState(false);
  // One line is a capsule; once the question wraps, the box becomes a card with continuous corners.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTall(el.offsetHeight > 60));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const add = (e: React.MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    openMenu(r.left, r.top - 6, [
      { icon: "text-quote", label: T.quoteNote, run: () => props.onPick(true) },
      { icon: "image-plus", label: T.addImage, run: () => addPic.current?.click() },
    ]);
  };
  return (
    <div className="composer">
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
            <button type="button" className="pill only main" onClick={() => props.onPick(false)}>
              {T.done}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
      <ComposerPrimitive.Root ref={box} className={`box ${tall || props.quoted.length || pics ? "tall" : ""}`}>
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
          <ComposerPrimitive.Input className="in" rows={1} maxRows={7} placeholder={T.askHint} aria-label={T.askHint} submitMode="enter" autoFocus />
          {running ? (
            <ComposerPrimitive.Cancel className="round go" aria-label={T.stopAnswer} title={T.stopAnswer}>
              <Icon n="square" />
            </ComposerPrimitive.Cancel>
          ) : (
            <ComposerPrimitive.Send className="round go" aria-label={T.send} title={T.send}>
              <Icon n="arrow-up" />
            </ComposerPrimitive.Send>
          )}
        </div>
      </ComposerPrimitive.Root>
    </div>
  );
}

export function Ask(props: {
  talkId: string;
  live: boolean;
  now: () => number;
  old: LiveQuestion[];
  turns: Turn[];
  setTurns: (f: (t: Turn[]) => Turn[]) => void;
  onPlay: (ms: number) => void;
  onClose: () => void;
  quoted: string[];
  setQuoted: (f: (q: string[]) => string[]) => void;
  picking: boolean;
  onPick: (on: boolean) => void;
  blockName: (id: string) => string | undefined;
  onShowBlock: (id: string) => void;
}) {
  const { talkId, live, turns, setTurns } = props;
  const [playing, setPlaying] = useState("");
  const [ideas, setIdeas] = useState<string[]>(live ? T.liveSuggest : []);
  const log = useRef<HTMLDivElement>(null);
  const stop = useRef<AbortController | null>(null);
  const asked = new Set(turns.map((t) => t.id));
  const all: Turn[] = [
    ...props.old
      .filter((q) => !asked.has(q.id))
      .map((q): Turn => ({ id: q.id, question: q.question, answer: q.answer, citations: q.citations, state: "done", blocks: q.blocks, imageCount: q.images })),
    ...turns,
  ];
  const byId = new Map(all.map((t) => [t.id, t]));

  // Questions already there when the panel opens do not move; new ones rise into place.
  const first = useRef(new Set(all.map((t) => t.id)));
  useEffect(() => {
    if (!live) suggest(talkId).then(setIdeas);
  }, [talkId, live]);

  async function send(question: string, extra: { blocks?: string[]; images?: string[] }, retryId?: string) {
    const id = retryId ?? crypto.randomUUID();
    const change = (p: Partial<Turn>) => setTurns((t) => t.map((x) => (x.id === id ? { ...x, ...p } : x)));
    const before = all.filter((t) => t.state === "done" && t.id !== id).slice(-4);
    if (retryId) {
      if (!turns.some((t) => t.id === id)) setTurns((t) => [...t, { ...byId.get(id)!, answer: "", citations: [], state: "waiting" }]);
      else change({ answer: "", citations: [], state: "waiting" });
    } else setTurns((t) => [...t, { id, question, answer: "", citations: [], state: "waiting", ...extra }]);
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
      if (r.savedQuestion) first.current.add(r.savedQuestion.id), setTurns((t) => t.map((x) => (x.id === id ? { ...x, id: r.savedQuestion!.id } : x)));
    } catch {
      change({ state: ctrl.signal.aborted ? "stopped" : "failed" });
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
  };

  useFade(log);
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

  return (
    <motion.aside
      id="ask"
      aria-label={T.ask}
      initial={{ x: "100%" }}
      animate={{ x: 0, transition: spring(PANE_OPEN) }}
      exit={{ x: "100%", transition: spring(PANE_CLOSE) }}
    >
      {/* Drag the left edge to make the panel wider or narrower. */}
      <div className="askgrip" onPointerDown={resize} title={T.resize} />
      <button className="round close" aria-label={T.closeAsk} title={T.closeAsk} onClick={props.onClose}>
        <Icon n="x" />
      </button>
      <AssistantRuntimeProvider runtime={runtime}>
        <Ctx.Provider value={shared}>
          <ThreadPrimitive.Root className="thread">
            <ThreadPrimitive.Viewport id="log" ref={log} aria-live="polite">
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
                          <ThreadPrimitive.Suggestion prompt={q} send className="idea">
                            {q}
                            <Icon n="arrow-up-right" />
                          </ThreadPrimitive.Suggestion>
                        </motion.div>
                      ))}
                    </div>
                  )}
                </div>
              </ThreadPrimitive.Empty>
              <ThreadPrimitive.Messages components={{ UserMessage: Mine, AssistantMessage: Answer }} />
            </ThreadPrimitive.Viewport>
            <Composer quoted={props.quoted} setQuoted={props.setQuoted} picking={props.picking} onPick={props.onPick} />
          </ThreadPrimitive.Root>
        </Ctx.Provider>
      </AssistantRuntimeProvider>
    </motion.aside>
  );
}
