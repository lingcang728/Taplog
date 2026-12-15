import { motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ask } from "../api";
import { reduced, spring } from "../lib/motion";
import { fmt, T } from "../lib/text";
import type { LiveQuestion, ResolvedCitation } from "../types";
import { Icon } from "./Icon";

export interface Turn {
  id: string;
  question: string;
  answer: string;
  citations: ResolvedCitation[];
  state: "waiting" | "done" | "failed";
}

/** Sentence numbers such as [#12, #15] become the play buttons, so they leave the text. */
const clean = (s: string) => s.replace(/\s*\[#[^\]]*\]?/g, "").replace(/\*\*/g, "").replace(/\s*`\s*`/g, "").trim();

/** Shows `code` as code. */
const rich = (s: string) => s.split(/`([^`\n]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));

/** One button per place in the talk, not one per sentence. */
const places = (list: ResolvedCitation[]) =>
  [...list].sort((a, b) => a.startMs - b.startMs).filter((c, i, all) => !i || c.startMs - all[i - 1].startMs > 12_000).slice(0, 6);

/**
 * The answer arrives in a few large pieces. Show it as a steady flow instead: the visible text catches up
 * with what has arrived, faster when it is far behind, and the newest words fade in at the end.
 */
function Flowing({ text, going }: { text: string; going: boolean }) {
  const [n, setN] = useState(going ? 0 : text.length);
  const target = useRef(text.length);
  target.current = text.length;
  useEffect(() => {
    if (reduced()) return setN(target.current);
    let raf = 0;
    let last = performance.now();
    let shown = n;
    const tick = (t: number) => {
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const behind = target.current - shown;
      if (behind > 0) {
        shown = Math.min(target.current, shown + Math.max(60 * dt, behind * 2.5 * dt));
        setN(Math.floor(shown));
      }
      if (behind > 0 || going) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [going]);
  const shown = text.slice(0, n);
  const cut = Math.max(0, shown.length - 18);
  return (
    <p>
      {rich(shown.slice(0, cut))}
      {cut < shown.length && <span className="fresh">{shown.slice(cut)}</span>}
    </p>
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
}) {
  const { talkId, live, turns, setTurns } = props;
  const [text, setText] = useState("");
  const [playing, setPlaying] = useState("");
  const log = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const asked = new Set(turns.map((t) => t.id));
  const all: Turn[] = [
    ...props.old.filter((q) => !asked.has(q.id)).map((q): Turn => ({ ...q, state: "done" })),
    ...turns,
  ];

  // Questions already there when the panel opens do not move; new ones rise into place.
  const first = useRef(new Set(all.map((t) => t.id)));
  useEffect(() => input.current?.focus({ preventScroll: true }), []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [turns]);

  async function send(question: string, retryId?: string) {
    const id = retryId ?? crypto.randomUUID();
    const change = (p: Partial<Turn>) => setTurns((t) => t.map((x) => (x.id === id || x.id === p.id ? { ...x, ...p } : x)));
    if (retryId) change({ answer: "", state: "waiting" });
    else setTurns((t) => [...t, { id, question, answer: "", citations: [], state: "waiting" }]);
    let answer = "";
    try {
      const r = await ask(talkId, { question, saveLive: live, askedAtMs: Math.round(props.now()) }, (d) => change({ answer: (answer += d) }));
      change({ answer: r.answer, citations: r.citations, state: "done" });
      if (r.savedQuestion) setTurns((t) => t.map((x) => (x.id === id ? { ...x, id: r.savedQuestion!.id } : x)));
    } catch {
      change({ state: "failed" });
    }
  }

  return (
    <motion.aside
      id="ask"
      aria-label={T.ask}
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      exit={{ x: "100%" }}
      transition={spring("layout")}
    >
      <button className="round close" aria-label={T.closeAsk} title={T.closeAsk} onClick={props.onClose}>
        <Icon n="x" />
      </button>
      <div id="log" ref={log} aria-live="polite">
        {all.map((t) => (
          <div key={t.id} className="turn">
            <motion.div
              className="me"
              initial={first.current.has(t.id) ? false : { opacity: 0, y: 18, scale: 0.94 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={spring("emphasis")}
              style={{ originX: 1, originY: 1 }}
            >
              {t.question}
            </motion.div>
            <div className="ai">
              {clean(t.answer) ? (
                <Flowing text={clean(t.answer)} going={!first.current.has(t.id) && t.state === "waiting"} />
              ) : (
                t.state === "waiting" && (
                  <motion.p className="wait" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring("control", 0.15)}>
                    <Icon n="loader-circle" />
                    {T.looking}
                  </motion.p>
                )
              )}
              {t.state === "failed" && (
                <p className="wait">
                  {T.askFailed}
                  <button className="pill only" onClick={() => send(t.question, t.id)}>{T.retry}</button>
                </p>
              )}
              {t.state === "done" && t.citations.length > 0 && (
                <motion.div className="cites" initial={first.current.has(t.id) ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={spring("control", 0.1)}>
                  {places(t.citations).map((c) => {
                    const key = t.id + c.sentenceId;
                    return (
                      <button key={key} className={`pill ${playing === key ? "on" : ""}`} disabled={live} title={c.text} onClick={() => (setPlaying(key), props.onPlay(c.startMs))}>
                        <Icon n="play" />
                        {fmt(c.startMs)}
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </div>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          send(text.trim());
          setText("");
        }}
      >
        <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={T.askHint} aria-label={T.askHint} autoComplete="off" />
        <button className="round" aria-label={T.send} title={T.send}>
          <Icon n="arrow-up" />
        </button>
      </form>
    </motion.aside>
  );
}
