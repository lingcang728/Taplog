import React, { useEffect, useMemo, useRef, useState } from "react";
import DOMPurify from "dompurify";
import {
  ArrowLeft,
  Ellipsis,
  Lock,
  Monitor,
  MonitorOff,
  Moon,
  MousePointerClick,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
} from "lucide-react";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import {
  createConfirm,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogIcon,
  GlassDialogTitle,
} from "@/components/liquid-glass/glass-dialog";
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuSeparator,
  GlassDropdownMenuTrigger,
} from "@/components/liquid-glass/glass-dropdown-menu";
import { toast } from "@/components/liquid-glass/glass-toast";
import {
  deleteTalkById,
  fetchTalkDetail,
  fmtMs,
  freezeTalkNote,
  triggerRewrite,
} from "../api";
import { DualTimeline } from "../components/DualTimeline";
import { QaPanel } from "../components/QaPanel";
import type { ThemePreference } from "../lib/theme";
import type {
  LiveQuestion,
  NoteBlock,
  NoteDocument,
  SourceKind,
  TalkDetailResponse,
} from "../types";

interface NotePageProps {
  talkId: string;
  onBack: () => void;
  themePreference: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
}

const SOURCE_LABEL: Record<SourceKind, string> = {
  main: "Main",
  again: "Revisited",
  caveat: "Caveat",
  example: "Example",
};

export const NotePage: React.FC<NotePageProps> = ({
  talkId,
  onBack,
  themePreference,
  onThemeChange,
}) => {
  const [data, setData] = useState<TalkDetailResponse | null>(null);
  const [noteVersion, setNoteVersion] = useState<"final" | "live">("final");
  const [displayMode, setDisplayMode] = useState<"visual" | "text">("visual");
  const [showVideo, setShowVideo] = useState(false);
  const [progress, setProgress] = useState<{ stage: string; pct: number } | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string | null>(null);
  const [activeBlockId, setActiveBlockId] = useState<string | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);
  const [hoverHint, setHoverHint] = useState<{ x: number; y: number; text: string } | null>(null);
  const [confirmFreeze] = useState(() => createConfirm());
  const [confirmDelete] = useState(() => createConfirm());

  const mediaRef = useRef<HTMLVideoElement>(null);

  async function reload() {
    const res = await fetchTalkDetail(talkId);
    setData(res);
    if (!res.finalNote && !res.frozenNote && res.liveNote) {
      setNoteVersion("live");
    } else if (res.finalNote || res.frozenNote) {
      setNoteVersion("final");
    }
  }

  useEffect(() => {
    reload();
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/talk/${encodeURIComponent(talkId)}`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === "progress") {
          setProgress({ stage: msg.stage, pct: msg.pct });
        } else if (msg.type === "rewrite_done") {
          setProgress(null);
          toast.success("Visual notes ready");
          reload();
        } else if (msg.type === "status") {
          setProgress(null);
          reload();
        } else if (msg.type === "error") {
          setProgress(null);
          toast.error("Generation interrupted", { description: msg.error });
          reload();
        }
      } catch {}
    };
    return () => ws.close();
  }, [talkId]);

  const activeNote: NoteDocument | null = useMemo(() => {
    if (!data) return null;
    if (noteVersion === "live" && data.liveNote) return data.liveNote;
    return data.frozenNote || data.finalNote || data.liveNote;
  }, [data, noteVersion]);

  useEffect(() => {
    if (activeNote?.sections?.length && !activeSectionId) {
      setActiveSectionId(activeNote.sections[0].id);
    }
  }, [activeNote, activeSectionId]);

  // Sync outline and timeline with scroll position
  useEffect(() => {
    if (!activeNote?.sections?.length) return;
    const els = activeNote.sections
      .map((s) => document.getElementById(`sec-${s.id}`))
      .filter((el): el is HTMLElement => Boolean(el));
    if (els.length === 0) return;

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) {
          const secId = visible[0].target.id.replace(/^sec-/, "");
          setActiveSectionId(secId);
        }
      },
      { rootMargin: "-15% 0px -65% 0px", threshold: 0 }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [activeNote, displayMode]);

  useEffect(() => {
    const timer = setTimeout(() => {
      (window as any).lucide?.createIcons?.();
    }, 30);
    return () => clearTimeout(timer);
  }, [activeNote, displayMode]);

  // Spacebar toggles play/pause when not typing in an input
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        tag === "BUTTON" ||
        tag === "SUMMARY" ||
        target.isContentEditable
      ) {
        return;
      }
      if (document.querySelector("[role='dialog'], [role='alertdialog']")) return;
      e.preventDefault();
      togglePlay();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const activeCaption = useMemo(() => {
    if (!data || data.sentences.length === 0) return "";
    const cur =
      data.sentences.find((s) => currentMs >= s.startMs && currentMs <= s.endMs + 400) ||
      data.sentences.filter((s) => s.startMs <= currentMs).slice(-1)[0];
    return cur ? cur.text : data.sentences[0].text;
  }, [data, currentMs]);

  function playFromMs(ms: number, blockId?: string) {
    const media = mediaRef.current;
    if (blockId) setActiveBlockId(blockId);
    if (!media) return;
    media.currentTime = Math.max(0, ms / 1000);
    setCurrentMs(ms);
    media.play().catch(() => {});
  }

  function togglePlay() {
    const media = mediaRef.current;
    if (!media) return;
    if (media.paused) media.play().catch(() => {});
    else media.pause();
  }

  function scrollToSection(secId: string) {
    setActiveSectionId(secId);
    document.getElementById(`sec-${secId}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function scrollToBlock(blockId: string) {
    setActiveBlockId(blockId);
    document.getElementById(`blk-${blockId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function handleSelectLiveQuestion(q: LiveQuestion) {
    setSelectedQuestionId(q.id);
    playFromMs(q.askedAtMs);
  }

  async function handleGenerateNotes() {
    try {
      setProgress({ stage: "Starting note generation…", pct: 5 });
      await triggerRewrite(talkId);
      reload();
    } catch (err: unknown) {
      setProgress(null);
      toast.error("Failed to start generation", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleFreeze() {
    if (!(await confirmFreeze())) return;
    try {
      await freezeTalkNote(talkId);
      toast.success("Final notes frozen");
      reload();
    } catch (err: unknown) {
      toast.error("Could not freeze notes", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  async function handleDelete() {
    if (!(await confirmDelete())) return;
    try {
      await deleteTalkById(talkId);
      toast.success("Talk deleted");
      onBack();
    } catch (err: unknown) {
      toast.error("Could not delete talk", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  // Dynamic talk palette CSS variables + scoped section CSS
  const customStyleText = useMemo(() => {
    if (!activeNote) return "";
    const p = activeNote.palette;
    const vars = p
      ? `.note-scope {
          --theme: ${p.theme || "#17808E"};
          --theme-soft: ${p.themeSoft || "#DCEFF1"};
          --c1: ${p.c1 || "#6D4EC4"};
          --c1-soft: ${p.c1Soft || "#ECE6F9"};
          --c2: ${p.c2 || "#C25419"};
          --c2-soft: ${p.c2Soft || "#FBE8DC"};
          --c3: ${p.c3 || "#4E7D24"};
          --c3-soft: ${p.c3Soft || "#E8F1DC"};
        }
        .dark .note-scope, [data-theme="dark"] .note-scope {
          --theme: ${p.themeDark || `color-mix(in srgb, ${p.theme || "#4FC1CF"} 62%, white)`};
          --theme-soft: ${p.themeSoftDark || `color-mix(in srgb, ${p.theme || "#4FC1CF"} 18%, #181C22)`};
          --c1-soft: color-mix(in srgb, ${p.c1 || "#B39CF5"} 18%, #181C22);
          --c2-soft: color-mix(in srgb, ${p.c2 || "#F08A4B"} 18%, #181C22);
          --c3-soft: color-mix(in srgb, ${p.c3 || "#9CCB64"} 18%, #181C22);
        }`
      : "";
    const secCss = activeNote.sections
      .map((s) => s.sectionCss || "")
      .filter(Boolean)
      .join("\n");
    return `${vars}\n${secCss}`;
  }, [activeNote]);

  if (!data) {
    return (
      <div className="min-h-dvh bg-[var(--bg)]">
        <header className="sticky top-0 z-20 px-5 py-3">
          <GlassButton size="md" material="clear" icon={<ArrowLeft />} iconPosition="start" onClick={onBack}>
            Talks
          </GlassButton>
        </header>
        <div className="mx-auto max-w-[720px] px-6 py-12">
          <div className="h-8 w-64 animate-pulse rounded-xl bg-[var(--soft)]" />
          <div className="mt-6 h-48 animate-pulse rounded-2xl border border-[var(--line)] bg-[var(--paper)]" />
        </div>
      </div>
    );
  }

  const { talk, questions } = data;
  const durationMs =
    talk.durationMs || (data.sentences.length ? data.sentences[data.sentences.length - 1].endMs : 0);
  const playPct = durationMs > 0 ? Math.min(100, Math.max(0, (currentMs / durationMs) * 100)) : 0;

  return (
    <div className="note-scope min-h-dvh bg-[var(--bg)]">
      {customStyleText && <style>{customStyleText}</style>}

      {/* Floating Glass Header — 40px (`md`) row over scrolling notes */}
      <header className="sticky top-0 z-30 border-b border-[var(--line)]/60 bg-[var(--bg)]/75 px-5 py-2.5 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1400px] items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <GlassButton
              size="md"
              material="clear"
              icon={<ArrowLeft />}
              iconPosition="start"
              onClick={onBack}
            >
              Talks
            </GlassButton>
            <div className="hidden min-w-0 items-baseline gap-2 md:flex">
              <span className="truncate text-[14.5px] font-semibold text-[var(--ink)] max-w-[280px] lg:max-w-[360px]">
                {activeNote?.title || talk.title}
              </span>
              <span className="shrink-0 font-mono text-[12px] text-[var(--muted)] tabular-nums">
                {fmtMs(durationMs)}
              </span>
            </div>
          </div>

          {/* Center: primary view controls */}
          <div className="flex shrink-0 items-center gap-3">
            {activeNote && (
              <GlassTabs
                aria-label="Note display mode"
                size="md"
                value={displayMode}
                onValueChange={setDisplayMode}
                options={[
                  { value: "visual", label: "Visual" },
                  { value: "text", label: "Text" },
                ]}
              />
            )}

            {data.liveNote && (data.finalNote || data.frozenNote) && (
              <GlassTabs
                aria-label="Note version"
                size="md"
                value={noteVersion}
                onValueChange={setNoteVersion}
                options={[
                  { value: "final", label: data.frozenNote ? "Final · Frozen" : "Final" },
                  { value: "live", label: "Live" },
                ]}
              />
            )}
          </div>

          {/* Trailing: primary CTA (only when needed) + overflow menu */}
          <div className="flex shrink-0 items-center gap-2.5">
            {(talk.status === "error" || (talk.status === "ready" && !data.finalNote)) &&
              !progress && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-[#17808E] text-white"
                  icon={<Sparkles />}
                  iconPosition="start"
                  onClick={handleGenerateNotes}
                >
                  Generate Notes
                </GlassButton>
              )}

            <GlassDropdownMenu>
              <GlassDropdownMenuTrigger aria-label="Talk options" className="w-10 !px-0">
                <Ellipsis />
              </GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="end">
                {data.finalNote && !data.frozenNote && (
                  <GlassDropdownMenuItem onSelect={() => void handleFreeze()}>
                    <Lock />
                    Freeze Final Notes
                  </GlassDropdownMenuItem>
                )}
                {data.finalNote && !data.frozenNote && talk.status === "ready" && (
                  <GlassDropdownMenuItem onSelect={() => void handleGenerateNotes()}>
                    <RefreshCw />
                    Regenerate Notes
                  </GlassDropdownMenuItem>
                )}
                {(data.finalNote && !data.frozenNote) && <GlassDropdownMenuSeparator />}
                <GlassDropdownMenuItem onSelect={() => onThemeChange("system")}>
                  <Monitor />
                  Theme: System {themePreference === "system" ? "✓" : ""}
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onThemeChange("light")}>
                  <Sun />
                  Theme: Light {themePreference === "light" ? "✓" : ""}
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onThemeChange("dark")}>
                  <Moon />
                  Theme: Dark {themePreference === "dark" ? "✓" : ""}
                </GlassDropdownMenuItem>
                <GlassDropdownMenuSeparator />
                <GlassDropdownMenuItem
                  destructive
                  className="!text-red-600 dark:!text-red-400"
                  onSelect={() => void handleDelete()}
                >
                  <Trash2 />
                  Delete Talk
                </GlassDropdownMenuItem>
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1400px] grid-cols-1 gap-7 px-5 lg:grid-cols-[minmax(0,1fr)_348px] xl:grid-cols-[196px_minmax(0,720px)_348px]">
        {/* Left Sticky Outline (plain panel) */}
        <aside className="sticky top-[61px] hidden h-[calc(100dvh-61px)] flex-col overflow-y-auto py-7 xl:flex">
          <div className="mb-2.5 px-2 text-[11px] font-semibold tracking-[0.08em] text-[var(--muted)] uppercase">
            Outline
          </div>
          <ol className="m-0 flex list-none flex-col gap-0.5 p-0">
            {(activeNote?.sections || []).map((sec, idx) => {
              const active = activeSectionId === sec.id;
              return (
                <li key={sec.id}>
                  <button
                    type="button"
                    onClick={() => scrollToSection(sec.id)}
                    className={`grid w-full grid-cols-[24px_1fr] items-baseline gap-1.5 rounded-xl px-2 py-1.5 text-left text-[13px] leading-snug transition-colors ${
                      active
                        ? "bg-[var(--theme-soft)] font-semibold text-[var(--ink)]"
                        : "text-[var(--ink2)] hover:bg-[var(--soft)]"
                    }`}
                  >
                    <span
                      className={`font-mono text-[11.5px] tabular-nums ${
                        active ? "text-[var(--theme)]" : "text-[var(--muted)]"
                      }`}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </span>
                    <span className="whitespace-normal">{sec.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="mt-6 flex flex-col gap-1.5 px-2 text-[11.5px] text-[var(--muted)]">
            <span className="inline-flex items-center gap-2">
              <i className="size-2.5 rounded-[3px] bg-[var(--theme)]" />
              First explained
            </span>
            <span className="inline-flex items-center gap-2">
              <i className="size-2.5 rounded-[3px] bg-[var(--again)]" />
              Revisited later
            </span>
            <span className="inline-flex items-center gap-2">
              <i className="size-2.5 rounded-[3px] bg-[var(--caveat)]" />
              Later caveat
            </span>
            <span className="inline-flex items-center gap-2">
              <i className="size-2.5 rounded-[3px] bg-[var(--example)]" />
              Example
            </span>
            <span className="inline-flex items-center gap-2">
              <i className="size-2.5 rounded-full bg-[var(--qa)]" />
              Live Q&amp;A
            </span>
          </div>

          <div className="mt-auto flex items-center gap-1.5 px-2 pt-4 text-[11.5px] text-[var(--muted)]">
            <MousePointerClick className="size-3.5 shrink-0" />
            <span>Right-click block to play</span>
          </div>
        </aside>

        {/* Center Visual / Text Note Canvas (wetype-visual-note style preserved) */}
        <main className="note-main">
          {activeNote?.kicker && <div className="kicker">{activeNote.kicker}</div>}
          <h1>{activeNote?.title || talk.title}</h1>
          <div className="text-[13px] text-[var(--muted)] tabular-nums">
            {talk.speaker ? `${talk.speaker} · ` : ""}
            {fmtMs(durationMs)} · {data.sentences.length} sentences
          </div>
          {activeNote?.lead && <p className="note-lead">{activeNote.lead}</p>}

          {(talk.status === "transcribing" || talk.status === "generating" || progress) && (
            <div className="my-5 rounded-2xl border border-[var(--theme)] bg-[var(--paper)] px-4 py-3 text-[13.5px]">
              <div className="mb-2 flex items-center justify-between gap-4">
                <strong className="font-medium text-[var(--ink)]">
                  {progress?.stage ||
                    (talk.status === "transcribing"
                      ? "Transcribing talk audio…"
                      : "Generating visual notes…")}
                </strong>
                <span className="font-mono text-[12px] text-[var(--muted)] tabular-nums">
                  {progress ? `${progress.pct}%` : "…"}
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-[var(--soft)]">
                <div
                  className="h-full rounded-full bg-[var(--theme)] transition-[width] duration-200"
                  style={{ width: `${progress?.pct ?? 18}%` }}
                />
              </div>
            </div>
          )}

          {talk.status === "error" && (
            <div className="my-5 flex items-center justify-between gap-4 rounded-2xl border border-[var(--caveat)] bg-[var(--caveat-soft)] px-4 py-3 text-[13.5px] text-[var(--caveat)]">
              <div className="min-w-0">
                <strong>Generation interrupted:</strong>{" "}
                {talk.errorMessage || "Unknown error"}
              </div>
              <GlassButton
                size="sm"
                material="tinted"
                className="bg-[#C25419] text-white"
                onClick={handleGenerateNotes}
              >
                Retry
              </GlassButton>
            </div>
          )}

          {!activeNote &&
            talk.status !== "generating" &&
            talk.status !== "transcribing" &&
            !progress && (
              <div className="my-8 flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--line-strong)] bg-[var(--paper)] px-6 py-12 text-center">
                <p className="mb-4 text-[14px] text-[var(--muted)]">
                  Transcript ready ({data.sentences.length} sentences).
                </p>
                <GlassButton
                  size="lg"
                  material="tinted"
                  className="bg-[#17808E] text-white"
                  icon={<Sparkles />}
                  iconPosition="start"
                  onClick={handleGenerateNotes}
                >
                  Generate Visual Notes
                </GlassButton>
              </div>
            )}

          {(activeNote?.sections || []).map((sec, sIdx) => {
            const secBlocks = activeNote!.blocks.filter((b) => b.section === sec.id);
            return (
              <section key={sec.id} id={`sec-${sec.id}`} className={`part sec-${sec.id}`}>
                <div className="ph">
                  <span className="num">{String(sIdx + 1).padStart(2, "0")}</span>
                  <h2>{sec.title}</h2>
                </div>

                {secBlocks.map((blk: NoteBlock) => {
                  const firstSrc = blk.sources[0];
                  const firstStart = firstSrc?.startMs ?? 0;
                  const hasCaveat = blk.sources.some((s) => s.kind === "caveat");
                  const isPlayingBlock = activeBlockId === blk.id;
                  const sanitized = DOMPurify.sanitize(blk.html || "", {
                    USE_PROFILES: { html: true, svg: true, svgFilters: true },
                    ADD_ATTR: [
                      "data-lucide",
                      "data-visual-type",
                      "data-visual-relation",
                      "data-visual-source",
                      "viewBox",
                      "aria-hidden",
                    ],
                  });

                  return (
                    <div
                      key={blk.id}
                      id={`blk-${blk.id}`}
                      className={`group/blk note-block ${hasCaveat ? "has-caveat" : ""} ${
                        isPlayingBlock ? "playing" : ""
                      }`}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        playFromMs(firstStart, blk.id);
                      }}
                      onMouseEnter={(e) => {
                        setActiveSectionId(sec.id);
                        setHoverHint({
                          x: e.clientX + 14,
                          y: e.clientY + 14,
                          text: `Right-click · ${fmtMs(firstStart)}`,
                        });
                      }}
                      onMouseMove={(e) => {
                        setHoverHint({
                          x: e.clientX + 14,
                          y: e.clientY + 14,
                          text: `Right-click · ${fmtMs(firstStart)}`,
                        });
                      }}
                      onMouseLeave={() => setHoverHint(null)}
                    >
                      <div className="blk-head">
                        <h3 className="blk-title">{blk.title}</h3>
                        <div className="src-pills">
                          {blk.sources.map((src, i) => (
                            <button
                              key={i}
                              type="button"
                              className={`src-pill k-${src.kind}`}
                              onClick={() => playFromMs(src.startMs ?? 0, blk.id)}
                              title={`Play audio from ${fmtMs(src.startMs ?? 0)}`}
                            >
                              {SOURCE_LABEL[src.kind]} · {fmtMs(src.startMs ?? 0)}
                            </button>
                          ))}
                          <button
                            type="button"
                            aria-label={`Play ${blk.title} from ${fmtMs(firstStart)}`}
                            title="Play audio (or right-click anywhere on block)"
                            onClick={() => playFromMs(firstStart, blk.id)}
                            className={`grid size-6 place-items-center rounded-full transition-colors ${
                              isPlayingBlock
                                ? "bg-[var(--theme)] text-white"
                                : "text-[var(--muted)] opacity-55 group-hover/blk:opacity-100 hover:bg-[var(--soft)] hover:text-[var(--theme)]"
                            }`}
                          >
                            <Volume2 className="size-3.5" />
                          </button>
                        </div>
                      </div>

                      {displayMode === "visual" && blk.html ? (
                        <div
                          className="blk-body"
                          dangerouslySetInnerHTML={{ __html: sanitized }}
                        />
                      ) : (
                        <ul className="plain-list">
                          {blk.plain.map((pt, i) => (
                            <li key={i}>{pt}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </main>

        {/* Right Sticky Rail: Dual Timeline + Player + Q&A */}
        <aside className="sticky top-[61px] flex h-[calc(100dvh-61px)] flex-col gap-2.5 py-4">
          {activeNote && (
            <DualTimeline
              note={activeNote}
              durationMs={durationMs}
              currentMs={currentMs}
              activeSectionId={activeSectionId}
              activeBlockId={activeBlockId}
              questions={questions}
              selectedQuestionId={selectedQuestionId}
              onSelectBlock={scrollToBlock}
              onSeekMs={(ms, blkId) => playFromMs(ms, blkId)}
              onSelectQuestion={handleSelectLiveQuestion}
            />
          )}

          {/* Media Player Card */}
          <div className="flex shrink-0 flex-col gap-2 rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3">
            <video
              ref={mediaRef}
              src={`/api/talks/${encodeURIComponent(talkId)}/media`}
              playsInline
              className={
                showVideo && talk.hasVideo
                  ? "block aspect-video w-full rounded-xl bg-black"
                  : "hidden"
              }
              onTimeUpdate={(e) => setCurrentMs(Math.round(e.currentTarget.currentTime * 1000))}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
            />

            <div className="flex items-center gap-2.5">
              <GlassButton
                size="sm"
                material="tinted"
                className="w-8 bg-[#17808E] !px-0 text-white"
                aria-label={isPlaying ? "Pause" : "Play"}
                onClick={togglePlay}
              >
                {isPlaying ? <Pause /> : <Play />}
              </GlassButton>

              <div
                role="slider"
                tabIndex={0}
                aria-label="Playback position"
                aria-valuemin={0}
                aria-valuemax={durationMs}
                aria-valuenow={currentMs}
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
                  playFromMs(Math.round(ratio * durationMs));
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") playFromMs(Math.max(0, currentMs - 5000));
                  if (e.key === "ArrowRight") playFromMs(Math.min(durationMs, currentMs + 5000));
                }}
                className="group/scrub flex h-6 flex-1 cursor-pointer items-center"
              >
                <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--soft)]">
                  <div
                    className="h-full rounded-full bg-[var(--theme)]"
                    style={{ width: `${playPct}%` }}
                  />
                </div>
              </div>

              <span className="shrink-0 font-mono text-[11.5px] text-[var(--muted)] tabular-nums">
                {fmtMs(currentMs)} / {fmtMs(durationMs)}
              </span>

              {talk.hasVideo && (
                <button
                  type="button"
                  aria-label={showVideo ? "Hide screen video" : "Show screen video"}
                  title={showVideo ? "Hide screen" : "Show screen"}
                  onClick={() => setShowVideo((v) => !v)}
                  className={`grid size-7 shrink-0 place-items-center rounded-lg transition-colors ${
                    showVideo
                      ? "bg-[var(--theme-soft)] text-[var(--theme)]"
                      : "text-[var(--muted)] hover:bg-[var(--soft)] hover:text-[var(--ink)]"
                  }`}
                >
                  {showVideo ? <MonitorOff className="size-3.5" /> : <Monitor className="size-3.5" />}
                </button>
              )}
            </div>

            <div className="line-clamp-2 min-h-[2.6em] text-[12.5px] leading-snug text-[var(--ink2)]">
              {activeCaption || <span className="text-[var(--muted)]">No transcript</span>}
            </div>
          </div>

          <QaPanel
            talkId={talkId}
            mode="review"
            savedLiveQuestions={questions}
            selectedLiveQuestionId={selectedQuestionId}
            onSelectLiveQuestion={setSelectedQuestionId}
            onJumpToMs={(ms) => playFromMs(ms)}
          />
        </aside>
      </div>

      {hoverHint && (
        <div
          style={{ left: hoverHint.x, top: hoverHint.y }}
          className="pointer-events-none fixed z-40 inline-flex items-center gap-1.5 rounded-full bg-[var(--ink)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--paper)] whitespace-nowrap tabular-nums opacity-92"
        >
          <Play className="size-2.5 fill-current" />
          {hoverHint.text}
        </div>
      )}

      {/* Freeze confirmation dialog */}
      <GlassDialog alert controller={confirmFreeze.controller}>
        <GlassDialogContent>
          <GlassDialogIcon>
            <Lock />
          </GlassDialogIcon>
          <GlassDialogTitle>Freeze final notes?</GlassDialogTitle>
          <GlassDialogDescription>
            Frozen notes become the read-only study version for evaluation.
          </GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet">Cancel</GlassDialogClose>
            <GlassDialogClose variant="solid" value="confirm">
              Freeze
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* Delete confirmation dialog */}
      <GlassDialog alert controller={confirmDelete.controller}>
        <GlassDialogContent>
          <GlassDialogIcon className="text-[#ff383c]">
            <Trash2 />
          </GlassDialogIcon>
          <GlassDialogTitle>Delete “{talk.title}”?</GlassDialogTitle>
          <GlassDialogDescription>
            Audio, transcript, and generated notes will be removed permanently.
          </GlassDialogDescription>
          <GlassDialogFooter>
            <GlassDialogClose variant="quiet">Cancel</GlassDialogClose>
            <GlassDialogClose variant="destructive" value="confirm">
              Delete
            </GlassDialogClose>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </div>
  );
};
