import React, { useEffect, useRef, useState } from "react";
import { ArrowUp, Play, X } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { fmtMs, streamQa } from "../api";
import type { LiveQuestion, ResolvedCitation } from "../types";

interface QaEntry {
  id: string;
  question: string;
  askedAtMs?: number;
  isLiveSaved?: boolean;
  thinking: string;
  answer: string;
  citations: ResolvedCitation[];
  loading?: boolean;
  error?: string;
}

interface QaPanelProps {
  talkId: string;
  mode: "live" | "review";
  elapsedMs?: number;
  savedLiveQuestions: LiveQuestion[];
  selectedLiveQuestionId?: string | null;
  onSelectLiveQuestion?: (id: string | null) => void;
  onQuestionSaved?: (q: LiveQuestion) => void;
  onJumpToMs?: (ms: number, sentenceId?: number) => void;
}

export const QaPanel: React.FC<QaPanelProps> = ({
  talkId,
  mode,
  elapsedMs = 0,
  savedLiveQuestions,
  selectedLiveQuestionId,
  onSelectLiveQuestion,
  onQuestionSaved,
  onJumpToMs,
}) => {
  const [entries, setEntries] = useState<QaEntry[]>([]);
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (mode === "live") {
      setEntries((prev) => {
        const loadingItems = prev.filter((e) => e.loading);
        const saved: QaEntry[] = savedLiveQuestions.map((q) => ({
          id: q.id,
          question: q.question,
          askedAtMs: q.askedAtMs,
          isLiveSaved: true,
          thinking: q.thinkingSummary || "",
          answer: q.answer,
          citations: q.citations,
        }));
        return [...saved, ...loadingItems];
      });
    }
  }, [mode, savedLiveQuestions]);

  useEffect(() => {
    if (!bodyRef.current) return;
    if (selectedLiveQuestionId) {
      bodyRef.current.scrollTop = 0;
    } else {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [entries, selectedLiveQuestionId]);

  const selectedSaved =
    mode === "review" && selectedLiveQuestionId
      ? savedLiveQuestions.find((q) => q.id === selectedLiveQuestionId) || null
      : null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = input.trim();
    if (!q || asking) return;
    setInput("");
    setAsking(true);
    if (mode === "review") onSelectLiveQuestion?.(null);

    const tempId = `tmp-${Date.now()}`;
    const newEntry: QaEntry = {
      id: tempId,
      question: q,
      askedAtMs: mode === "live" ? elapsedMs : undefined,
      isLiveSaved: mode === "live",
      thinking: "",
      answer: "",
      citations: [],
      loading: true,
    };
    setEntries((prev) => [...prev, newEntry]);

    await streamQa(
      talkId,
      { question: q, saveLive: mode === "live", askedAtMs: mode === "live" ? elapsedMs : undefined },
      {
        onThinking: (delta) => {
          setEntries((prev) =>
            prev.map((it) => (it.id === tempId ? { ...it, thinking: it.thinking + delta } : it))
          );
        },
        onDelta: (delta) => {
          setEntries((prev) =>
            prev.map((it) => (it.id === tempId ? { ...it, answer: it.answer + delta } : it))
          );
        },
        onDone: (res) => {
          setEntries((prev) =>
            prev.map((it) =>
              it.id === tempId
                ? {
                    ...it,
                    id: res.savedQuestion?.id || tempId,
                    answer: res.answer,
                    thinking: res.thinkingSummary || it.thinking,
                    citations: res.citations || [],
                    loading: false,
                  }
                : it
            )
          );
          if (res.savedQuestion) onQuestionSaved?.(res.savedQuestion);
          setAsking(false);
        },
        onError: (msg) => {
          setEntries((prev) =>
            prev.map((it) => (it.id === tempId ? { ...it, loading: false, error: msg } : it))
          );
          setAsking(false);
        },
      }
    );
  }

  return (
    <div
      className={`flex flex-col overflow-hidden bg-[var(--paper)] ${
        mode === "live"
          ? "h-full min-h-0 flex-1"
          : "min-h-[210px] max-h-[300px] shrink-0 rounded-2xl border border-[var(--line)]"
      }`}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--line)] px-3.5 py-2.5 text-[12.5px] font-semibold text-[var(--ink)]">
        <span>{mode === "live" ? "Live Q&A" : "Q&A"}</span>
        {mode === "review" && savedLiveQuestions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {savedLiveQuestions.map((lq) => {
              const active = selectedLiveQuestionId === lq.id;
              return (
                <button
                  key={lq.id}
                  type="button"
                  onClick={() => onSelectLiveQuestion?.(active ? null : lq.id)}
                  title={lq.question}
                  className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                    active
                      ? "border border-[var(--qa)] bg-[var(--qa-soft)] text-[var(--ink)]"
                      : "border border-[var(--qa-line)] bg-[var(--qa-soft)]/70 text-[var(--ink2)] hover:bg-[var(--qa-soft)]"
                  }`}
                >
                  {fmtMs(lq.askedAtMs)}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div ref={bodyRef} className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
        {selectedSaved && (
          <div className="flex shrink-0 flex-col gap-2">
            <div className="flex items-center justify-between text-[11px] font-medium text-[var(--qa)]">
              <span className="tabular-nums">Live question · {fmtMs(selectedSaved.askedAtMs)}</span>
              <button
                type="button"
                aria-label="Close saved question"
                onClick={() => onSelectLiveQuestion?.(null)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)]"
              >
                <X className="size-3" />
              </button>
            </div>
            <div className="self-end rounded-xl border border-[var(--qa-line)] bg-[var(--qa-soft)] px-3 py-2 text-[13px] text-[var(--ink)]">
              {selectedSaved.question}
            </div>
            <div className="rounded-xl border border-[var(--line)] bg-[var(--bg)]/60 px-3 py-2.5 text-[13px] leading-relaxed text-[var(--ink2)]">
              <div className="whitespace-pre-wrap">{selectedSaved.answer}</div>
              {selectedSaved.citations.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedSaved.citations.map((c) => (
                    <button
                      key={c.sentenceId}
                      type="button"
                      onClick={() => onJumpToMs?.(c.startMs, c.sentenceId)}
                      title={c.text}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--theme-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--theme)] tabular-nums transition-opacity hover:opacity-85"
                    >
                      <Play className="size-2.5 fill-current" />
                      {fmtMs(c.startMs)}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {!selectedSaved && entries.length === 0 && (
          <div className="my-auto py-4 text-center text-[12.5px] text-[var(--muted)]">
            {mode === "live" ? "Ask about the talk so far" : "Ask about this talk"}
          </div>
        )}

        {!selectedSaved &&
          entries.map((it) => (
            <React.Fragment key={it.id}>
              <div className="max-w-[90%] shrink-0 self-end rounded-xl bg-[var(--soft)] px-3 py-2 text-[13px] text-[var(--ink)]">
                {typeof it.askedAtMs === "number" && (
                  <div className="mb-0.5 font-mono text-[10.5px] text-[var(--muted)] tabular-nums">
                    {fmtMs(it.askedAtMs)}
                  </div>
                )}
                {it.question}
              </div>
              <div className="max-w-[96%] shrink-0 self-start rounded-xl border border-[var(--line)] bg-[var(--paper)] px-3 py-2 text-[13px] leading-relaxed text-[var(--ink2)]">
                {it.loading && !it.answer && (
                  <div className="text-[12px] text-[var(--muted)]">
                    {it.thinking ? "Thinking…" : "Searching transcript…"}
                  </div>
                )}
                {it.thinking && !it.loading && (
                  <details className="mb-1.5 text-[11.5px] text-[var(--muted)]">
                    <summary className="cursor-pointer select-none hover:text-[var(--ink2)]">
                      Reasoning
                    </summary>
                    <div className="mt-1 whitespace-pre-wrap">{it.thinking}</div>
                  </details>
                )}
                {it.error ? (
                  <div className="text-[12.5px] text-[var(--caveat)]">{it.error}</div>
                ) : (
                  <div className="whitespace-pre-wrap">{it.answer}</div>
                )}
                {it.citations.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {it.citations.map((c) => (
                      <button
                        key={c.sentenceId}
                        type="button"
                        onClick={() => onJumpToMs?.(c.startMs, c.sentenceId)}
                        title={c.text}
                        className="inline-flex items-center gap-1 rounded-full bg-[var(--theme-soft)] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[var(--theme)] tabular-nums transition-opacity hover:opacity-85"
                      >
                        <Play className="size-2.5 fill-current" />
                        {fmtMs(c.startMs)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </React.Fragment>
          ))}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex shrink-0 items-center gap-2 border-t border-[var(--line)] p-2.5"
      >
        <GlassInput
          size="sm"
          clearable={false}
          aria-label="Ask a question"
          value={input}
          onValueChange={(next) => setInput(next)}
          placeholder={mode === "live" ? "Ask about the talk…" : "Ask a question…"}
          disabled={asking}
          className="w-full min-w-0 flex-1"
        />
        <GlassButton
          size="sm"
          type="submit"
          material="tinted"
          aria-label="Send question"
          disabled={asking || !input.trim()}
          className="w-8 bg-[#17808E] !px-0 text-white"
        >
          <ArrowUp />
        </GlassButton>
      </form>
    </div>
  );
};
