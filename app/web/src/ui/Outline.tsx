import { animate } from "motion";
import { memo, type RefObject, useEffect, useRef } from "react";
import { reduced, spring } from "../lib/motion";
import { T } from "../lib/text";
import type { NoteDocument } from "../types";
import { useFade } from "./Fade";

/**
 * The parts of the note, beside it. While the note grows, every block has its line here as soon as the pen
 * starts it, and the line being written is marked. In a finished note the parts are enough.
 */
export const Outline = memo(function Outline({ note, section, growing, pen, onGo, innerRef }: {
  note: NoteDocument | null;
  /** The part in view. */
  section: string;
  growing: boolean;
  /** The block being written. */
  pen?: string;
  onGo: (selector: string) => void;
  innerRef: RefObject<HTMLElement | null>;
}) {
  useFade(innerRef, true);
  const looked = useRef(0);
  useEffect(() => {
    const box = innerRef.current;
    const el = pen && box?.querySelector<HTMLElement>(`[data-line="${pen}"]`);
    // Someone looking through the outline is left alone for a while.
    if (!box || !el || performance.now() - looked.current < 6000) return;
    const to = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, el.offsetTop - box.clientHeight * 0.6));
    if (Math.abs(to - box.scrollTop) < 1) return;
    if (reduced()) return void (box.scrollTop = to);
    const run = animate(box.scrollTop, to, { ...spring(["navigation", { bounce: 0 }]), onUpdate: (v) => (box.scrollTop = v) });
    return () => run.stop();
  }, [pen, innerRef]);
  const link = (key: string, text: string, selector: string, cls: string) => (
    <a key={key} data-line={key} href={location.hash} className={cls} onClick={(e) => (e.preventDefault(), onGo(selector))}>
      {text}
    </a>
  );
  return (
    <nav ref={innerRef as RefObject<HTMLElement>} aria-label={T.outline} className={growing ? "growing" : undefined} onWheel={() => (looked.current = performance.now())}>
      {note?.sections.map((s) => {
        const blocks = growing ? note.blocks.filter((b) => b.section === s.id) : [];
        const old = blocks.length > 0 && blocks.every((b) => b.old);
        return [
          link(s.id, s.title, `[data-sec="${s.id}"]`, `${s.id === section && !growing ? "on" : ""}${old ? " old" : ""}`),
          ...blocks.map((b) => link(b.id, b.title, `[data-b="${b.id}"]`, `line${b.id === pen ? " on" : ""}${b.old ? " old" : ""}`)),
        ];
      })}
    </nav>
  );
});
