import { memo, useCallback, useSyncExternalStore } from "react";
import { isLate } from "../lib/note";
import type { NoteStream } from "../lib/stream";
import { fmt } from "../lib/text";
import type { NoteBlock, NoteDocument, TranscriptSentence } from "../types";
import { IntelligentBlock } from "../intelligent-ui/IntelligentBlock";

/** One block, the same element from its first word to its last change, so nothing jumps when it is saved. */
const Block = memo(function Block({
  b,
  writing,
  fresh,
  stream,
  onUiRendered,
}: {
  b: NoteBlock;
  writing: boolean;
  /** Written from nothing, as opposed to a block the pen goes on with. */
  fresh: boolean;
  stream: NoteStream;
  onUiRendered?: (blockId: string) => void;
}) {
  const subscribe = useCallback((f: () => void) => stream.subscribeText(b.id)(f), [stream, b.id]);
  const typed = useSyncExternalStore(subscribe, () => stream.text(b.id));
  const ui = typed ?? b.ui;
  return (
    <div className={`blk${isLate(b) ? " late" : ""}${writing ? " writing" : ""}${fresh ? " fresh" : ""}`} data-b={b.id}>
      <h3>{b.title}</h3>
      {ui !== undefined && (
        <div className="body iu-body">
          <IntelligentBlock blockId={b.id} source={ui} drafting={writing} onRendered={onUiRendered} />
        </div>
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
    const block: NoteBlock = { id: d.id, section: d.sectionId, title: d.title, topic: d.topic, ui: "", plain: [], sources: d.sources, rev: 1 };
    const at = blocks.findIndex((b) => b.id === d.id);
    if (at >= 0) blocks[at] = { ...blocks[at], title: d.title, topic: d.topic, sources: d.sources };
    else blocks.push(block);
    if (!sections.some((s) => s.id === d.sectionId)) sections.push({ id: d.sectionId, title: d.sectionTitle || d.title });
  }
  return { ...note, sections, blocks };
}

export const Note = memo(function Note({
  note,
  stream,
  onUiRendered,
}: {
  /** Already joined with the stream. */
  note: NoteDocument;
  stream: NoteStream;
  onUiRendered?: (blockId: string) => void;
}) {
  const p = note.palette;
  const colors = p && {
    "--theme": p.theme, "--theme-soft": p.themeSoft, "--c1": p.c1, "--c1-soft": p.c1Soft,
    "--c2": p.c2, "--c2-soft": p.c2Soft, "--c3": p.c3, "--c3-soft": p.c3Soft,
  };
  const pen = stream.items().find((x) => !x.queued)?.draft;
  return (
    <div className="notebody" style={colors as React.CSSProperties}>
      {note.sections.map((s) => {
        const blocks = note.blocks.filter((b) => b.section === s.id);
        if (!blocks.length) return null;
        return (
          <section key={s.id} className={`part sec-${s.id}`} data-sec={s.id}>
            <h2>{s.title}</h2>
            {blocks.map((b) => (
              <Block key={b.id} b={b} writing={pen?.id === b.id} fresh={pen?.id === b.id && !pen.before} stream={stream} onUiRendered={onUiRendered} />
            ))}
          </section>
        );
      })}
    </div>
  );
});
