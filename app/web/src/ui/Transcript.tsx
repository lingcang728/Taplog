import { animate } from "motion";
import { memo, type RefObject, useEffect, useMemo, useRef } from "react";
import { reduced, spring } from "../lib/motion";
import { fmt, T } from "../lib/text";
import type { TranscriptSentence } from "../types";
import { useFade } from "./Fade";
import { paragraphs } from "./Note";

/** Latin text needs a space between sentences, Chinese does not. */
const gap = (text: string) => (/[\x21-\x7e]$/.test(text) ? " " : "");

/** A time stands above the first paragraph and then about once a minute, enough to find a place again. */
const STAMP_MS = 60_000;

/**
 * The words of an imported file, beside the growing note: running text in the place and type of the outline.
 * The sentences the pen is working on take the outline's colour for "here".
 */
export const Transcript = memo(function Transcript({
  sentences,
  interim,
  growing,
  writing,
  onPlay,
  innerRef,
}: {
  sentences: TranscriptSentence[];
  interim: string;
  /** New words are still coming in at the end. */
  growing: boolean;
  writing: Array<[number, number]>;
  /** A press on a time plays the talk from there. */
  onPlay: (ms: number) => void;
  innerRef: RefObject<HTMLDivElement | null>;
}) {
  useFade(innerRef);
  const paras = useMemo(() => paragraphs(sentences, 160), [sentences]);
  const stamps = useMemo(() => {
    const out = new Set<number>();
    let last = -Infinity;
    for (const [{ startMs }] of paras) if (startMs - last >= STAMP_MS) out.add((last = startMs));
    return out;
  }, [paras]);
  const on = (id: number) => writing.some(([a, b]) => id >= a && id <= b);

  // Follows the newest words, or the pen once everything is transcribed, until the reader scrolls.
  const away = useRef(false);
  const first = writing[0]?.[0];
  useEffect(() => {
    const box = innerRef.current;
    if (!box || away.current) return;
    const at = growing ? null : box.querySelector<HTMLElement>(`[data-sid="${first}"]`);
    if (!growing && !at) return;
    const end = box.scrollHeight - box.clientHeight;
    const to = at ? Math.min(end, Math.max(0, at.offsetTop - box.clientHeight / 3)) : end;
    if (Math.abs(to - box.scrollTop) < 1) return;
    if (reduced()) return void (box.scrollTop = to);
    const run = animate(box.scrollTop, to, { ...spring(["navigation", { bounce: 0 }]), onUpdate: (v) => (box.scrollTop = v) });
    return () => run.stop();
  }, [sentences.length, interim, growing, first, innerRef]);
  useEffect(() => {
    const box = innerRef.current;
    if (!box) return;
    let timer = 0;
    const moved = () => {
      away.current = true;
      clearTimeout(timer);
      // At the end again, or left alone for a while: go on following.
      const back = (ms: number, always: boolean) =>
        (timer = window.setTimeout(() => {
          if (always || box.scrollHeight - box.clientHeight - box.scrollTop < 40) away.current = false;
          else back(9000, true);
        }, ms));
      back(300, false);
    };
    box.addEventListener("wheel", moved, { passive: true });
    box.addEventListener("touchmove", moved, { passive: true });
    return () => (clearTimeout(timer), box.removeEventListener("wheel", moved), box.removeEventListener("touchmove", moved));
  }, [innerRef]);

  return (
    <div className="spoken" ref={innerRef} role="log" aria-label={T.transcript}>
      {paras.map((p, i) => (
        <p key={p[0].startMs} className={stamps.has(p[0].startMs) ? "timed" : undefined}>
          {stamps.has(p[0].startMs) && <button title={T.play} onClick={() => onPlay(p[0].startMs)}>{fmt(p[0].startMs)}</button>}
          {p.map((s) => (
            <span key={s.id} data-sid={s.id} className={on(s.id) ? "on" : undefined}>
              {s.text + gap(s.text)}
            </span>
          ))}
          {interim && i === paras.length - 1 && <span className="now">{interim}</span>}
        </p>
      ))}
      {interim && !paras.length && <p><span className="now">{interim}</span></p>}
    </div>
  );
});
