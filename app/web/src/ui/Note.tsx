import { animate } from "motion";
import { memo, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { isLate, plain } from "../lib/note";
import { reduced, spring } from "../lib/motion";
import type { NoteStream } from "../lib/stream";
import { fmt, T } from "../lib/text";
import type { NoteBlock, NoteDocument, TranscriptSentence } from "../types";
import { IntelligentBlock } from "../intelligent-ui/IntelligentBlock";
import { Icon } from "./Icon";

/** One block, the same element from its first word to its last change, so nothing jumps when it is saved. */
const Block = memo(function Block({
  b,
  writing,
  fresh,
  old,
  textOnly,
  leaving,
  stream,
  onUiRendered,
}: {
  b: NoteBlock;
  writing: boolean;
  /** Written from nothing, as opposed to a block the pen goes on with. */
  fresh: boolean;
  /** From the note that is being replaced: pale and soft, until the pen gets here. */
  old: boolean;
  /** Render the plain-text bullet summary instead of diagrams/UI. */
  textOnly?: boolean;
  /** Its new version has started: it folds away. Called when it is gone. */
  leaving?: (id: string) => void;
  stream: NoteStream;
  onUiRendered?: (blockId: string) => void;
}) {
  const subscribe = useCallback((f: () => void) => stream.subscribeText(b.id)(f), [stream, b.id]);
  const typed = useSyncExternalStore(subscribe, () => stream.text(b.id));
  const ui = typed ?? b.ui;
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!leaving || !el) return;
    if (reduced()) return leaving(b.id);
    el.style.overflow = "clip";
    const run = animate(el, { height: [el.offsetHeight, 0], marginBottom: [32, 0], opacity: [null, 0] }, spring(["navigation", { duration: 0.5, bounce: 0 }]));
    run.finished.then(() => leaving(b.id)).catch(() => {});
    return () => run.stop();
  }, [leaving, b.id]);
  const showPlain = textOnly && Array.isArray(b.plain) && b.plain.length > 0;
  return (
    <div ref={box} className={`blk${old ? " old" : ""}${isLate(b) ? " late" : ""}${writing ? " writing" : ""}${fresh ? " fresh" : ""}`} data-b={b.id}>
      <h3>{b.title}</h3>
      {showPlain ? (
        <ul className="plain">
          {b.plain.map((item, i) => {
            const p = plain(item);
            const range = p.s && p.s.length >= 2 ? `${p.s[0]}-${p.s[1]}` : p.s?.[0] !== undefined ? `${p.s[0]}-${p.s[0]}` : undefined;
            return (
              <li key={i} data-s={range}>
                {p.text}
              </li>
            );
          })}
        </ul>
      ) : (
        ui !== undefined && (
          <div className="body iu-body">
            <IntelligentBlock blockId={b.id} source={ui} drafting={writing} onRendered={onUiRendered} />
          </div>
        )
      )}
    </div>
  );
});

/** Sentences joined into paragraphs at pauses, so a transcript reads as text and not as a list. */
export function paragraphs(list: TranscriptSentence[], size = 420) {
  const out: TranscriptSentence[][] = [];
  let length = 0;
  for (const s of list) {
    const p = out.at(-1);
    const prev = p?.at(-1);
    // A few words before a pause are not a paragraph yet.
    if (p && prev && (length < 24 || (s.startMs - prev.endMs < 1500 && length <= size))) p.push(s);
    else out.push([s]), (length = 0);
    length += s.text.length;
  }
  return out;
}

/** The words heard so far, before there is any note. Right-click a paragraph to hear it. */
export function Script({ sentences }: { sentences: TranscriptSentence[] }) {
  return (
    <div className="script">
      {paragraphs(sentences).map((p) => (
        <p key={p[0].startMs} data-ms={p[0].startMs}>
          <time>{fmt(p[0].startMs)}</time>
          {p.map((s) => s.text).join(" ")}
        </p>
      ))}
    </div>
  );
}

/** The note together with the blocks being written. Blocks that wait for their turn are left out. */
export function withStream(note: NoteDocument, stream: NoteStream): NoteDocument {
  const items = stream.items();
  if (!items.length) return note;
  const waiting = new Set(items.filter((x) => x.queued && !x.draft.before).map((x) => x.draft.id));
  const blocks = note.blocks.filter((b) => !waiting.has(b.id));
  const sections = [...note.sections];
  for (const { draft: d, queued } of items) {
    if (queued) continue;
    const block: NoteBlock = { id: d.id, section: d.sectionId, title: d.title, topic: d.topic, ui: "", plain: [], sources: d.sources ?? [], rev: 1 };
    const at = blocks.findIndex((b) => b.id === d.id);
    if (at >= 0) blocks[at] = { ...blocks[at], title: d.title, topic: d.topic, sources: d.sources ?? blocks[at].sources };
    else blocks.push(block);
    if (!sections.some((s) => s.id === d.sectionId)) sections.push({ id: d.sectionId, title: d.sectionTitle || d.title });
  }
  return { ...note, sections, blocks };
}

/** Old blocks the new note has just replaced. They stay for the moment it takes them to fold away. */
function useLeaving(note: NoteDocument) {
  const before = useRef(note);
  const [gone, setGone] = useState<NoteBlock[]>([]);
  const left = useRef<{ gone: NoteBlock[]; sections: NoteDocument["sections"] }>({ gone: [], sections: [] });
  let list = gone;
  if (before.current !== note) {
    const ids = new Set(note.blocks.map((b) => b.id));
    const fresh = before.current.blocks.filter((b) => b.old && !ids.has(b.id));
    // Only while one block after another is replaced. When everything changes at once, nothing is held back.
    if (fresh.length && note.blocks.some((b) => !b.old)) list = [...gone.filter((b) => !ids.has(b.id)), ...fresh];
    left.current = { gone: list, sections: [...before.current.sections, ...left.current.sections] };
    before.current = note;
  }
  useLayoutEffect(() => void (left.current.gone !== gone && setGone(left.current.gone)));
  const done = useCallback((id: string) => {
    left.current = { ...left.current, gone: left.current.gone.filter((b) => b.id !== id) };
    setGone(left.current.gone);
  }, []);
  if (!list.length) return { note, leaving: null, done };
  const firstOld = note.blocks.findIndex((b) => b.old);
  const at = firstOld < 0 ? note.blocks.length : firstOld;
  const sections = [...note.sections];
  for (const b of list) {
    if (sections.some((s) => s.id === b.section)) continue;
    const s = left.current.sections.find((x) => x.id === b.section);
    const next = sections.findIndex((x) => note.blocks.some((k) => k.old && k.section === x.id));
    if (s) sections.splice(next < 0 ? sections.length : next, 0, s);
  }
  return { note: { ...note, sections, blocks: [...note.blocks.slice(0, at), ...list, ...note.blocks.slice(at)] }, leaving: new Set(list.map((b) => b.id)), done };
}

export const Note = memo(function Note({
  note: given,
  stream,
  mode = "visual",
  limit,
  onUiRendered,
}: {
  /** Already joined with the stream. */
  note: NoteDocument;
  stream: NoteStream;
  mode?: "visual" | "text";
  /** Optional cap on initial rendered blocks (used during the opening zoom so below-the-fold blocks mount right after). */
  limit?: number;
  onUiRendered?: (blockId: string) => void;
}) {
  const { note, leaving, done } = useLeaving(given);
  const p = note.palette;
  const colors = p && {
    "--theme": p.theme, "--theme-soft": p.themeSoft, "--c1": p.c1, "--c1-soft": p.c1Soft,
    "--c2": p.c2, "--c2-soft": p.c2Soft, "--c3": p.c3, "--c3-soft": p.c3Soft,
  };
  const pen = stream.items().find((x) => !x.queued)?.draft;
  let remaining = limit ?? Infinity;
  return (
    <div className="notebody" style={colors as React.CSSProperties}>
      {note.sections.map((s) => {
        if (remaining <= 0) return null;
        const all = note.blocks.filter((b) => b.section === s.id);
        if (!all.length) return null;
        const blocks = remaining < all.length ? all.slice(0, remaining) : all;
        remaining -= blocks.length;
        return (
          <section key={s.id} className={`part sec-${s.id}${blocks.every((b) => b.old) ? " old" : ""}`} data-sec={s.id}>
            <h2>{s.title}</h2>
            {blocks.map((b) => (
              <Block key={b.id} b={b} writing={pen?.id === b.id} fresh={pen?.id === b.id && !pen.before} old={!!b.old} textOnly={mode === "text"} leaving={leaving?.has(b.id) ? done : undefined} stream={stream} onUiRendered={onUiRendered} />
            ))}
          </section>
        );
      })}
    </div>
  );
});

/**
 * Floating notice centered inside the *visible* slice of the blurred old note while the final note is
 * being generated. As the reader scrolls up and less than half the notice fits, it rides the edge of
 * the blurred region straight off-screen instead of sticking.
 */
export function OldNoteHint({ article, active }: { article: RefObject<HTMLElement | null>; active: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const w = wrap.current;
    const p = pill.current;
    const root = article.current;
    if (!active || !w || !p || !root) {
      if (w) w.style.opacity = "0";
      return;
    }
    let raf = 0;
    const update = () => {
      raf = 0;
      const oldEls = root.querySelectorAll<HTMLElement>(".part.old > h2, .blk.old");
      let oldTop = Infinity;
      let oldBottom = -Infinity;
      for (const el of oldEls) {
        const r = el.getBoundingClientRect();
        if (r.height <= 0) continue;
        if (r.top < oldTop) oldTop = r.top;
        if (r.bottom > oldBottom) oldBottom = r.bottom;
      }
      if (!Number.isFinite(oldTop) || oldBottom <= oldTop) {
        w.style.opacity = "0";
        return;
      }
      const h = p.offsetHeight || 40;
      const half = h / 2;
      const visTop = Math.max(oldTop, 0);
      const visBottom = Math.min(oldBottom, innerHeight);
      const center = (visTop + visBottom) / 2;
      // Clamp within the old region itself so once less than half fits, it moves out with the region.
      const y = Math.max(oldTop + half, Math.min(oldBottom - half, center));
      const nr = root.getBoundingClientRect();
      const x = nr.left + nr.width / 2;
      const hidden = y + half <= 0 || y - half >= innerHeight;
      w.style.transform = `translate3d(${x.toFixed(1)}px, ${(y - half).toFixed(1)}px, 0) translateX(-50%)`;
      w.style.opacity = hidden ? "0" : "1";
    };
    const soon = () => (raf ||= requestAnimationFrame(update));
    update();
    addEventListener("scroll", soon, { passive: true });
    addEventListener("resize", soon);
    const ro = new ResizeObserver(soon);
    ro.observe(root);
    const mo = new MutationObserver(soon);
    mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("scroll", soon);
      removeEventListener("resize", soon);
      ro.disconnect();
      mo.disconnect();
    };
  }, [article, active]);

  if (!active) return null;
  return (
    <div ref={wrap} className="old-hint-wrap" role="status" aria-live="polite">
      <div ref={pill} className="old-hint">
        <Icon n="loader-circle" />
        <span>{T.rewritingHere}</span>
      </div>
    </div>
  );
}
