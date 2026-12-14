import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FileAudio,
  FileVideo,
  Mic,
  Monitor,
  Moon,
  Search,
  Sun,
  Trash2,
  Upload,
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
  GlassDropdownMenuTrigger,
} from "@/components/liquid-glass/glass-dropdown-menu";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { toast } from "@/components/liquid-glass/glass-toast";
import { deleteTalkById, fetchTalks, fmtMs, importLocalTalk, importUploadTalk } from "../api";
import type { ThemePreference } from "../lib/theme";
import type { TalkMeta } from "../types";

interface HomePageProps {
  onOpenTalk: (id: string) => void;
  onStartRecord: () => void;
  themePreference: ThemePreference;
  onThemeChange: (pref: ThemePreference) => void;
}

function formatDateShort(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const HomePage: React.FC<HomePageProps> = ({
  onOpenTalk,
  onStartRecord,
  themePreference,
  onThemeChange,
}) => {
  const [talks, setTalks] = useState<TalkMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [importTab, setImportTab] = useState<"upload" | "local">("upload");
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [title, setTitle] = useState("");
  const [localMediaPath, setLocalMediaPath] = useState("");
  const [localSrtPath, setLocalSrtPath] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [importError, setImportError] = useState("");
  const [pendingDelete, setPendingDelete] = useState<TalkMeta | null>(null);
  const [askDelete] = useState(() => createConfirm());
  const fileInputRef = useRef<HTMLInputElement>(null);

  async function refresh() {
    try {
      setTalks(await fetchTalks());
      setLoadError("");
    } catch (e: unknown) {
      setLoadError(e instanceof Error ? e.message : "Failed to load talks");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, []);

  const filteredTalks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return talks;
    return talks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        (t.speaker && t.speaker.toLowerCase().includes(q))
    );
  }, [talks, query]);

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    setImportError("");
    setBusy(true);
    try {
      let created: TalkMeta;
      if (importTab === "upload") {
        if (!file) throw new Error("Select an audio or video file.");
        created = await importUploadTalk(file, title || file.name.replace(/\.[^.]+$/, ""));
      } else {
        if (!localMediaPath.trim()) throw new Error("Enter a local media file path.");
        created = await importLocalTalk({
          title: title.trim() || undefined,
          mediaPath: localMediaPath.trim(),
          srtPath: localSrtPath.trim() || undefined,
          autoRewrite: true,
        });
      }
      setShowImport(false);
      setFile(null);
      setTitle("");
      setLocalMediaPath("");
      setLocalSrtPath("");
      toast.success("Talk imported", { description: created.title });
      onOpenTalk(created.id);
    } catch (err: unknown) {
      setImportError(err instanceof Error ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteTalk(talk: TalkMeta) {
    setPendingDelete(talk);
    const confirmed = await askDelete();
    if (!confirmed) return;
    try {
      await deleteTalkById(talk.id);
      toast.success("Talk deleted", { description: talk.title });
      refresh();
    } catch (err: unknown) {
      toast.error("Could not delete talk", {
        description: err instanceof Error ? err.message : undefined,
      });
    }
  }

  return (
    <div className="relative min-h-dvh">
      <div
        aria-hidden
        className="app-backdrop-grid pointer-events-none fixed inset-x-0 top-0 -z-10 h-96"
      />

      {/* Floating glass toolbar — 40px controls (`md`) */}
      <header className="sticky top-0 z-20 px-6 py-3">
        <div className="mx-auto flex max-w-[920px] items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              aria-hidden
              className="grid size-7 shrink-0 place-items-center rounded-lg bg-[var(--theme)] text-[11px] font-bold tracking-tight text-white"
            >
              TV
            </span>
            <span className="truncate text-[15px] font-semibold tracking-tight text-[var(--ink)]">
              Traceable Visual Notes
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <GlassDropdownMenu>
              <GlassDropdownMenuTrigger
                aria-label="Appearance"
                className="w-10 !px-0"
              >
                {themePreference === "dark" ? (
                  <Moon />
                ) : themePreference === "light" ? (
                  <Sun />
                ) : (
                  <Monitor />
                )}
              </GlassDropdownMenuTrigger>
              <GlassDropdownMenuContent align="end">
                <GlassDropdownMenuItem onSelect={() => onThemeChange("system")}>
                  <Monitor />
                  System
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onThemeChange("light")}>
                  <Sun />
                  Light
                </GlassDropdownMenuItem>
                <GlassDropdownMenuItem onSelect={() => onThemeChange("dark")}>
                  <Moon />
                  Dark
                </GlassDropdownMenuItem>
              </GlassDropdownMenuContent>
            </GlassDropdownMenu>

            <GlassButton
              size="md"
              material="clear"
              icon={<Upload />}
              iconPosition="start"
              onClick={() => {
                setImportError("");
                setShowImport(true);
              }}
            >
              Import
            </GlassButton>

            <GlassButton
              size="md"
              material="tinted"
              className="bg-[#17808E] text-white"
              icon={<Mic />}
              iconPosition="start"
              onClick={onStartRecord}
            >
              Record
            </GlassButton>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[840px] px-6 pt-10 pb-24">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-baseline gap-2.5">
            <h1 className="m-0 text-[28px] font-semibold tracking-[-0.025em] text-[var(--ink)]">
              Talks
            </h1>
            {!loading && talks.length > 0 && (
              <span className="text-[13px] font-medium text-[var(--muted)] tabular-nums">
                {talks.length}
              </span>
            )}
          </div>

          {talks.length >= 4 && (
            <GlassInput
              size="md"
              start={<Search />}
              aria-label="Filter talks"
              placeholder="Filter talks"
              value={query}
              onValueChange={setQuery}
              className="w-64"
            />
          )}
        </div>

        {loadError && (
          <div className="mb-4 rounded-2xl border border-[var(--caveat)] bg-[var(--caveat-soft)] px-4 py-3 text-[13.5px] text-[var(--caveat)]">
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col gap-3">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="h-[74px] animate-pulse rounded-2xl border border-[var(--line)] bg-[var(--paper)]/70"
              />
            ))}
          </div>
        ) : talks.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-[28px] border border-dashed border-[var(--line-strong)] bg-[var(--paper)] px-6 py-16 text-center">
            <div className="mb-4 grid size-12 place-items-center rounded-2xl bg-[var(--theme-soft)] text-[var(--theme)]">
              <Mic className="size-5" />
            </div>
            <h2 className="m-0 text-[17px] font-semibold text-[var(--ink)]">No talks yet</h2>
            <div className="mt-6 flex items-center gap-3">
              <GlassButton
                size="lg"
                material="tinted"
                className="bg-[#17808E] text-white"
                icon={<Mic />}
                iconPosition="start"
                onClick={onStartRecord}
              >
                Record Talk
              </GlassButton>
              <GlassButton
                size="lg"
                material="clear"
                icon={<Upload />}
                iconPosition="start"
                onClick={() => {
                  setImportError("");
                  setShowImport(true);
                }}
              >
                Import File
              </GlassButton>
            </div>
          </div>
        ) : filteredTalks.length === 0 ? (
          <div className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-6 py-12 text-center text-[14px] text-[var(--muted)]">
            No talks match “{query}”
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {filteredTalks.map((t) => {
              const needsNotes =
                t.status === "ready" && !t.hasFinalNote && !t.hasLiveNote && !t.hasFrozenNote;
              return (
                <article
                  key={t.id}
                  className="group flex items-center gap-4 rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-5 py-4 transition-colors duration-150 hover:border-[var(--theme)]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenTalk(t.id)}
                    className="min-w-0 flex-1 cursor-pointer text-left outline-none"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="truncate text-[15.5px] font-medium text-[var(--ink)] group-hover:text-[var(--theme)] transition-colors">
                        {t.title}
                      </span>
                      {t.hasFrozenNote && (
                        <span className="shrink-0 rounded-full bg-[var(--theme-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--theme)]">
                          Frozen
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12.5px] text-[var(--muted)] tabular-nums">
                      <span>{formatDateShort(t.createdAt)}</span>
                      <span aria-hidden>·</span>
                      <span>{t.durationMs > 0 ? fmtMs(t.durationMs) : "—"}</span>
                      <span aria-hidden>·</span>
                      <span>{t.sourceType === "import" ? "Imported" : "Recorded"}</span>
                      {t.speaker && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="truncate max-w-[240px]">{t.speaker}</span>
                        </>
                      )}
                    </div>
                  </button>

                  {t.status !== "ready" && (
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                        t.status === "recording" || t.status === "error"
                          ? "bg-[var(--caveat-soft)] text-[var(--caveat)]"
                          : "bg-[var(--theme-soft)] text-[var(--theme)]"
                      }`}
                    >
                      {t.status === "generating"
                        ? "Generating notes"
                        : t.status === "transcribing"
                        ? "Transcribing"
                        : t.status === "recording"
                        ? "Live"
                        : "Error"}
                    </span>
                  )}

                  {needsNotes && (
                    <span className="shrink-0 rounded-full bg-[var(--soft)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--muted)]">
                      Transcript only
                    </span>
                  )}

                  <button
                    type="button"
                    aria-label={`Delete ${t.title}`}
                    onClick={() => void handleDeleteTalk(t)}
                    className="grid size-8 shrink-0 place-items-center rounded-lg text-[var(--muted)] opacity-60 transition-colors hover:bg-[var(--caveat-soft)] hover:text-[var(--caveat)] hover:opacity-100 focus-visible:opacity-100"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Import Talk GlassDialog */}
      <GlassDialog
        open={showImport}
        onOpenChange={(open) => {
          if (!busy) setShowImport(open);
        }}
      >
        <GlassDialogContent className="w-[min(30rem,calc(100%-2rem))]">
          <GlassDialogTitle>Import Talk</GlassDialogTitle>

          <GlassTabs
            aria-label="Import source"
            size="md"
            value={importTab}
            onValueChange={(v) => {
              setImportTab(v);
              setImportError("");
            }}
            options={[
              { value: "upload", label: "Upload file" },
              { value: "local", label: "Local path" },
            ]}
          />

          <form onSubmit={handleImport} className="flex flex-col gap-3.5">
            <input
              type="text"
              aria-label="Talk title (optional)"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title (optional)"
              className="h-11 w-full rounded-full bg-current/[0.07] px-4 text-[14.5px] font-medium outline-none placeholder:font-normal placeholder:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF]"
            />

            {importTab === "upload" ? (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/*,audio/*"
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragOver(false);
                    const f = e.dataTransfer.files?.[0];
                    if (f) setFile(f);
                  }}
                  className={`flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed px-4 py-6 text-center transition-colors ${
                    dragOver
                      ? "border-[#17808E] bg-[#17808E]/10"
                      : "border-current/20 bg-current/[0.04] hover:border-current/35"
                  }`}
                >
                  {file ? (
                    <>
                      <span className="flex items-center gap-2 text-[14px] font-medium">
                        {file.type.startsWith("video/") ? (
                          <FileVideo className="size-4" />
                        ) : (
                          <FileAudio className="size-4" />
                        )}
                        <span className="max-w-[260px] truncate">{file.name}</span>
                      </span>
                      <span className="text-[12px] opacity-60 tabular-nums">
                        {formatBytes(file.size)} · Click to replace
                      </span>
                    </>
                  ) : (
                    <>
                      <Upload className="size-5 opacity-60" />
                      <span className="text-[13.5px] font-medium">
                        Drop audio or video, or browse
                      </span>
                      <span className="text-[11.5px] opacity-55">
                        .mp4, .webm, .m4a, .mp3, .wav
                      </span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <input
                  type="text"
                  aria-label="Local media path"
                  value={localMediaPath}
                  onChange={(e) => setLocalMediaPath(e.target.value)}
                  placeholder="/path/to/talk.mp4"
                  className="h-11 w-full rounded-full bg-current/[0.07] px-4 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-[14px] placeholder:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF]"
                />
                <input
                  type="text"
                  aria-label="Optional subtitle path"
                  value={localSrtPath}
                  onChange={(e) => setLocalSrtPath(e.target.value)}
                  placeholder="Subtitle .srt / .vtt path (optional)"
                  className="h-11 w-full rounded-full bg-current/[0.07] px-4 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-[14px] placeholder:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF]"
                />
              </div>
            )}

            {importError && (
              <div className="px-1 text-[12.5px] font-medium text-[#ff383c]">{importError}</div>
            )}

            <GlassDialogFooter>
              <GlassDialogClose variant="quiet" disabled={busy}>
                Cancel
              </GlassDialogClose>
              <GlassDialogClose type="submit" variant="solid" disabled={busy}>
                {busy ? "Importing…" : "Import"}
              </GlassDialogClose>
            </GlassDialogFooter>
          </form>
        </GlassDialogContent>
      </GlassDialog>

      {/* Delete Confirmation Alert Dialog */}
      <GlassDialog alert controller={askDelete.controller}>
        <GlassDialogContent>
          <GlassDialogIcon className="text-[#ff383c]">
            <Trash2 />
          </GlassDialogIcon>
          <GlassDialogTitle>Delete “{pendingDelete?.title}”?</GlassDialogTitle>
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
