import { memo, useRef } from "react";
import { isLate } from "../lib/note";
import { fmt, T } from "../lib/text";
import type { LiveDraft, NoteBlock, NoteDocument, TranscriptSentence } from "../types";
import { Icon } from "./Icon";
import { IntelligentBlock } from "../intelligent-ui/IntelligentBlock";

const Block = memo(function Block({
  b,
  queued,
  onUiRendered,
}: {
  b: NoteBlock;
  queued?: boolean;
  onUiRendered?: (blockId: string) => void;
}) {
  return (
    <div className={`blk ${isLate(b) ? "late" : ""}${queued ? " drafting" : ""}`} data-b={b.id}>
      <div className="blk-title">
        <h3>{b.title}</h3>
        {queued && <span className="draft-tag">{T.drawingBlock}</span>}
      </div>
      {b.ui ? (
        <div className="body iu-body">
          <IntelligentBlock blockId={b.id} source={b.ui} drafting={queued} onRendered={queued ? undefined : onUiRendered} />
        </div>
      ) : null}
    </div>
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

/** The words heard so far, before there is any note. Right-click a paragraph to hear it. */
export function Script({ sentences }: { sentences: TranscriptSentence[] }) {
  const first = useRef<Set<number> | null>(null);
  const paras = paragraphs(sentences);
  first.current ??= new Set(paras.map((p) => p[0].startMs));
  return (
    <div className="script">
      {paras.map((p) => (
        <p key={p[0].startMs} data-ms={p[0].startMs}>
          <time>{fmt(p[0].startMs)}</time>
          {p.map((s) => s.text).join(" ")}
        </p>
      ))}
    </div>
  );
}

export const Note = memo(function Note({
  note,
  sentences,
  onUiRendered,
  drafts,
}: {
  note: NoteDocument;
  sentences: TranscriptSentence[];
  onUiRendered?: (blockId: string) => void;
  /** Blocks whose Intelligent UI source is still streaming in (possibly from several sections at once). */
  drafts?: LiveDraft[];
}) {
  const p = note.palette;
  const colors = p && {
    "--theme": p.theme, "--theme-soft": p.themeSoft, "--c1": p.c1, "--c1-soft": p.c1Soft,
    "--c2": p.c2, "--c2-soft": p.c2Soft, "--c3": p.c3, "--c3-soft": p.c3Soft,
  };

  const liveDrafts = drafts ?? [];
  const sections = [...note.sections];
  for (const d of liveDrafts) {
    if (!sections.some((s) => s.id === d.sectionId)) {
      sections.push({
        id: d.sectionId,
        title: d.sectionTitle || d.title || T.drawingBlock,
      });
    }
  }

  return (
    <div className="notebody" style={colors as React.CSSProperties}>
      {sections.map((s) => {
        let blocks = note.blocks.filter((b) => b.section === s.id);
        const inSection = liveDrafts.filter((d) => d.sectionId === s.id);
        const drafting = new Set(inSection.map((d) => d.id));
        for (const d of inSection) {
          const pseudo: NoteBlock = {
            id: d.id,
            section: d.sectionId,
            title: d.title || T.drawingBlock,
            topic: d.topic,
            ui: d.ui,
            plain: [],
            sources: d.sources ?? [],
            rev: 1,
          };
          const at = blocks.findIndex((b) => b.id === d.id);
          blocks = at >= 0 ? blocks.map((b, i) => (i === at ? pseudo : b)) : [...blocks, pseudo];
        }
        const wait = s.pending && !blocks.length;
        const pendingCount = s.pending ? sentences.filter((x) => x.id >= s.pending![0] && x.id <= s.pending![1]).length : 0;
        return (
          <section key={s.id} className={`part sec-${s.id}`} data-sec={s.id}>
            <h2>{s.title}</h2>
            {wait ? (
              <div className="pending">
                <p className="drawing">
                  <Icon n="loader-circle" />
                  {T.drawingSection}
                </p>
                <div className="pending-bars" aria-hidden="true">
                  <i /><i /><i />
                </div>
                {pendingCount > 0 ? <p className="pending-more">{T.pendingMore(pendingCount)}</p> : null}
              </div>
            ) : (
              blocks.map((b) => (
                <Block
                  key={b.id}
                  b={b}
                  queued={drafting.has(b.id)}
                  onUiRendered={onUiRendered}
                />
              ))
            )}
          </section>
        );
      })}
    </div>
  );
});
