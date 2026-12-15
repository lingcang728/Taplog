import { motion } from "motion/react";
import { memo, useLayoutEffect, useMemo, useRef } from "react";
import { ARRIVE, spring } from "../lib/motion";
import { isLate, plain, prepare, roundCorners, scopeCss, takeStyles } from "../lib/note";
import { fmt, T } from "../lib/text";
import type { NoteBlock, NoteDocument, TranscriptSentence } from "../types";
import { Icon } from "./Icon";

/** A new piece of the note unrolls downward from a short strip as it rises into place. */
// The clip reaches a little past the block, so highlights that hang over its edges are never cut,
// and is dropped once the block is in place.
const enter = { opacity: 0, y: 24, clipPath: "inset(-20px -20px 88% -20px round 30px)" };
const shown = { opacity: 1, y: 0, clipPath: "inset(-20px -20px -6% -20px round 0px)", transitionEnd: { clipPath: "none" } };

const Block = memo(function Block({ b, text, fresh }: { b: NoteBlock; text: boolean; fresh: boolean }) {
  const { html, css } = useMemo(() => {
    const parts = takeStyles(b.html || "");
    return { html: prepare(parts.html), css: scopeCss(`[data-b="${b.id}"]`, parts.css) };
  }, [b.html, b.id]);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (body.current) roundCorners(body.current);
  }, [html, text]);
  return (
    <motion.div
      className={`blk ${isLate(b) ? "late" : ""}`}
      data-b={b.id}
      initial={fresh ? enter : false}
      animate={shown}
      transition={spring(ARRIVE)}
    >
      {!text && css && <style>{css}</style>}
      <h3>{b.title}</h3>
      {text || !html ? (
        <ul className="plain">
          {b.plain.map(plain).map((p, i) => (
            <li key={i} data-s={p.s?.join("-")}>
              {p.text}
            </li>
          ))}
        </ul>
      ) : (
        <div className="body" ref={body} dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </motion.div>
  );
});

/** Sentences joined into paragraphs at pauses, so a transcript reads as text and not as a list. */
function paragraphs(list: TranscriptSentence[]) {
  const out: TranscriptSentence[][] = [];
  for (const s of list) {
    const p = out.at(-1);
    const prev = p?.at(-1);
    const long = p ? p.reduce((n, x) => n + x.text.length, 0) > 420 : false;
    if (p && prev && s.startMs - prev.endMs < 1500 && !long) p.push(s);
    else out.push([s]);
  }
  return out;
}

/**
 * The words heard so far, before there is any note. Right-click a paragraph to hear it.
 * Paragraphs that arrive after the page opened slide in.
 */
export function Script({ sentences }: { sentences: TranscriptSentence[] }) {
  const first = useRef<Set<number> | null>(null);
  const paras = paragraphs(sentences);
  first.current ??= new Set(paras.map((p) => p[0].startMs));
  return (
    <div className="script">
      {paras.map((p) => (
        <motion.p
          key={p[0].startMs}
          data-ms={p[0].startMs}
          initial={first.current!.has(p[0].startMs) ? false : enter}
          animate={shown}
          transition={spring(ARRIVE)}
        >
          <time>{fmt(p[0].startMs)}</time>
          {p.map((s) => s.text).join(" ")}
        </motion.p>
      ))}
    </div>
  );
}

export const Note = memo(function Note({ note, text, sentences }: { note: NoteDocument; text: boolean; sentences: TranscriptSentence[] }) {
  const p = note.palette;
  const colors = p && {
    "--theme": p.theme, "--theme-soft": p.themeSoft, "--c1": p.c1, "--c1-soft": p.c1Soft,
    "--c2": p.c2, "--c2-soft": p.c2Soft, "--c3": p.c3, "--c3-soft": p.c3Soft,
  };
  // Blocks already there when the page opened stay still; only new ones move in.
  const seen = useRef<Set<string> | null>(null);
  seen.current ??= new Set(note.blocks.map((b) => b.id));
  return (
    <div className="notebody" style={colors as React.CSSProperties}>
      {note.sections.map((s) => {
        const blocks = note.blocks.filter((b) => b.section === s.id);
        const wait = s.pending && !blocks.length;
        return (
          <section key={s.id} className={`part sec-${s.id}`} data-sec={s.id}>
            {!text && s.sectionCss && <style>{scopeCss(`.sec-${s.id}`, s.sectionCss)}</style>}
            <h2>{s.title}</h2>
            {wait ? (
              <div className="pending">
                <p className="drawing">
                  <Icon n="loader-circle" />
                  {T.drawingSection}
                </p>
                <Script sentences={sentences.filter((x) => x.id >= s.pending![0] && x.id <= s.pending![1])} />
              </div>
            ) : (
              blocks.map((b) => <Block key={b.id} b={b} text={text} fresh={!seen.current!.has(b.id)} />)
            )}
          </section>
        );
      })}
    </div>
  );
});
