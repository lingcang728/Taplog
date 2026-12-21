import { AnimatePresence, animate, motion } from "motion/react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { api, noServer, watch } from "../api";
import { collectSpots, type Spot, spotAt } from "../lib/note";
import { PANE_CLOSE, PANE_OPEN, POP, POP_BACK, reduced, spring } from "../lib/motion";
import { cancelZoom, origin, takeLoaded, zoomIn, zoomOut } from "../lib/zoom";
import { PageFade, useFade } from "../ui/Fade";
import { Morph } from "../ui/Morph";
import { stepShare, stepText } from "../lib/progress";
import { Rail, type RailData } from "../lib/rail";
import { RecError, type Recorder, type Stopped, type Trouble } from "../lib/recorder";
import { fmt, saved, T } from "../lib/text";
import type { LiveDraft, NoteBlock, NoteDocument, NoteSource, TalkDetailResponse, TranscriptSentence } from "../types";
import { Ask } from "../ui/Ask";
import { dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Note, Script } from "../ui/Note";
import { Popover } from "../ui/Popover";
import { ServerDown } from "../ui/ServerDown";
import { Waves } from "../ui/Waves";
import { GlassLayer } from "../components/liquid-glass/glass-layer";
import { darkGlass, Glass } from "../ui/Glass";

const ALERTS: Record<Trouble, [color: "red" | "yel", icon: string, text: string]> = {
  silent: ["red", "mic-off", T.silent],
  server: ["yel", "server-off", T.serverGone],
  offline: ["yel", "wifi-off", T.offline],
  auth: ["yel", "key-round", T.asrAuth],
  nokey: ["yel", "key-round", T.asrNoKey],
  failed: ["yel", "captions-off", T.asrFailed],
  sysended: ["yel", "volume-x", T.sysOnlyEnded],
  notes: ["yel", "file-clock", T.notesFailed],
};

function beep() {
  const ctx = new AudioContext();
  const tone = ctx.createOscillator();
  const vol = ctx.createGain();
  vol.gain.value = 0.15;
  tone.frequency.setValueAtTime(660, 0);
  tone.frequency.setValueAtTime(440, ctx.currentTime + 0.2);
  tone.connect(vol).connect(ctx.destination);
  tone.start();
  tone.stop(ctx.currentTime + 0.45);
  tone.onended = () => ctx.close();
}

/** What the page shows for the few frames before the talk has loaded. */
const stub = (id: string): TalkDetailResponse => ({
  talk: { id, title: "", createdAt: "", durationMs: 0, language: "", sourceType: "import", mediaFile: "", hasVideo: false, status: "ready", hasLiveNote: false, hasFinalNote: false, hasFrozenNote: false },
  sentences: [], liveNote: null, finalNote: null, frozenNote: null, draftNote: null, questions: [],
});

/** The live transcript on the left. Memoised so scrubbing the timeline (changing `now`) never
 * re-renders hundreds of spoken lines. */
const LiveTranscript = memo(function LiveTranscript({
  sentences,
  interim,
  live,
  status,
  asrProgress,
  listRef,
  usedRanges,
}: {
  sentences: TranscriptSentence[];
  interim: string;
  live: boolean;
  status?: string;
  asrProgress: { done?: number; total?: number } | null;
  listRef: RefObject<HTMLDivElement | null>;
  usedRanges: Array<[number, number]>;
}) {
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [sentences.length, interim, listRef]);
  const used = (id: number) => usedRanges.some(([a, b]) => id >= a && id <= b);
  return (
    <section className="live-transcript" aria-label={T.liveTranscript}>
      <div className="lt-head">
        <span className={`lt-bars${status === "transcribing" || live ? " on" : ""}`} aria-hidden="true">
          <i /><i /><i /><i /><i />
        </span>
        <span className="lt-title">{status === "transcribing" || live ? T.liveTranscript : T.liveTranscriptDone}</span>
        <span className="lt-count">{T.lineCount(sentences.length)}</span>
      </div>
      <div className="lt-list" ref={listRef}>
        {sentences.map((s, i) => (
          <div
            key={`${s.id}-${s.startMs}`}
            data-sid={s.id}
            className={`lt-line${i === sentences.length - 1 && !(live && interim) ? " latest" : ""}${used(s.id) ? " used" : ""}`}
          >
            <span className="lt-sid">#{s.id}</span>
            <span className="lt-text">{s.text}</span>
          </div>
        ))}
        {live && interim ? (
          <div className="lt-line interim latest">
            <span className="lt-sid">…</span>
            <span className="lt-text">{interim}</span>
          </div>
        ) : null}
        {!sentences.length && !(live && interim) ? (
          <div className="lt-empty">
            {status === "transcribing" ? T.transcribing : live ? T.listening : T.noteWaiting}
          </div>
        ) : null}
      </div>
      <div className="lt-foot">
        <span>{status === "transcribing" || live ? T.asrLive : T.asrDone}</span>
        <span>
          {asrProgress
            ? `${fmt(asrProgress.done ?? 0)} / ${fmt(asrProgress.total ?? 0)}`
            : T.lineCount(sentences.length)}
        </span>
      </div>
    </section>
  );
});

/** One page for recording and for reading. Only the bottom bar changes. */
export function Talk({ id, recorder, onRecorded, onLeaving, onBack }: { id: string; recorder: Recorder | null; onRecorded: () => void; onLeaving?: () => void; onBack: () => void }) {
  const [d, setD] = useState<TalkDetailResponse | null>(() => takeLoaded(id));
  const [pct, setPct] = useState(0);
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [interim, setInterim] = useState("");
  const [mics, setMics] = useState<MediaDeviceInfo[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, LiveDraft>>({});
  const [newCards, setNewCards] = useState(0);
  const [asking, setAsking] = useState(false);
  // Note blocks quoted into the next question, and whether the note is waiting for them to be picked.
  const [quoted, setQuoted] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [script, setScript] = useState(false);
  const [picture, setPicture] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [section, setSection] = useState("");
  // The right-click hint shows at the top of the first few notes someone opens, until they close it.
  const [tipSeen, setTipSeen] = useState(() => {
    const shown = saved.get<string[]>("rightClickShown", []);
    return saved.get("rightClick", false) || (shown.length >= 3 && !shown.includes(id));
  });
  const [layout, setLayout] = useState(false);
  const [uiEpoch, setUiEpoch] = useState(0);
  // Intelligent UI blocks draw asynchronously from their sandbox; recount their cited spots when they land.
  const uiRendered = useCallback(() => setUiEpoch((n) => n + 1), []);
  const [tip, setTip] = useState<{ x: number; y: number; text: string; color?: string } | null>(null);

  const live = !!recorder && !saving;
  const draftList = useMemo(() => Object.values(drafts), [drafts]);
  // While the rewrite is in progress show its draft (planned sections + finished blocks); otherwise
  // show the live note, and once ready only the final note.
  const note: NoteDocument | null = d
    ? d.talk.status === "generating" || d.talk.status === "transcribing" || d.talk.status === "recording"
      ? d.draftNote ?? d.liveNote ?? d.finalNote ?? null
      : d.finalNote ?? d.draftNote ?? d.liveNote ?? null
    : null;
  const status = d?.talk.status;
  const working = !recorder && (status === "transcribing" || status === "generating" || status === "recording");
  const active = live || working || saving;
  // While transcribing / writing / recording, show the transcript on the left and the growing note on the right.
  const split = live || (!recorder && (status === "transcribing" || status === "generating"));
  const asrProgress = d?.talk.progress?.step === "asr" ? d.talk.progress : null;
  const blocks = (note?.blocks.length ?? 0) + draftList.filter((x) => !note?.blocks.some((b) => b.id === x.id)).length;
  // The very first live block can be streaming before any note document exists on disk.
  const shownNote: NoteDocument | null =
    note ?? (draftList.length > 0 ? { version: "live", generatedAt: "", sections: [], blocks: [] } : null);
  const draftSourcesKey = draftList
    .map((x) => `${x.id}:${x.sectionId}:${(x.sources ?? []).map((s) => `${s.kind}${s.sentences?.join("-")}`).join(",")}`)
    .join("|");
  const draftRanges = useMemo<Array<[number, number]>>(() => {
    const out: Array<[number, number]> = [];
    for (const x of draftList) {
      for (const s of x.sources ?? []) {
        const [a, b] = s.sentences ?? [];
        if (Number.isFinite(a) && Number.isFinite(b)) out.push([Math.min(a, b), Math.max(a, b)]);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftSourcesKey]);
  // The overview also needs live lines for streaming draft blocks (with the same ids as the DOM).
  const spotsNote = useMemo<NoteDocument | null>(() => {
    if (!note && !draftList.length) return null;
    const base: NoteDocument = note ?? { version: "live", generatedAt: "", sections: [], blocks: [] };
    if (!draftList.length) return base;
    const byId = new Map<string, NoteBlock>(base.blocks.map((b) => [b.id, b]));
    for (const x of draftList) {
      byId.set(x.id, {
        id: x.id,
        section: x.sectionId,
        title: x.title || "",
        topic: x.topic,
        ui: x.ui,
        plain: [],
        sources: (x.sources ?? []) as NoteSource[],
        rev: 1,
      });
    }
    return { ...base, blocks: [...byId.values()] };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [note, draftSourcesKey]);

  const article = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const transcriptList = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // The bar and the card that rises from it are dark clear glass (Liquid Glass UI); its buttons are tinted glass.
  const dark = useMemo(() => darkGlass("--glass-dark-cover", "--glass-bar-frost"), []);
  const card = useMemo(() => darkGlass("--glass-card-cover"), []);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const mini = useRef<HTMLCanvasElement>(null);
  const map = useRef<SVGSVGElement>(null);
  const miniLens = useRef<HTMLDivElement>(null);
  const railHandle = useRef<HTMLDivElement>(null);
  const grip = useRef<HTMLDivElement>(null);
  const rail = useRef<Rail | null>(null);
  const spots = useRef<Spot[]>([]);
  const hover = useRef<HTMLElement | null>(null);
  const lit = useRef<HTMLElement | null>(null);
  const followRef = useRef(true);
  const activeRef = useRef(false);
  activeRef.current = active;
  const seenIds = useRef<Set<string> | null>(null);
  const anchor = useRef<{ el: Element; top: number } | null>(null);

  const railData = useRef<RailData>(null!);
  railData.current = {
    spots: spots.current, section, hover: hover.current, now, live, questions: d?.questions ?? [],
    duration: live ? Math.max(5 * 60_000, now) : d?.talk.durationMs || 1,
  };

  // ---------- data ----------
  const [down, setDown] = useState(false);
  const zooming = useRef(true);
  const pendingSync = useRef(false);
  const load = useCallback(
    () =>
      api
        .talk(id)
        .then((x) => {
          seenIds.current = null;
          setD(x);
          setDown(false);
        })
        .catch((e) => (noServer(e) ? setDown(true) : onBack())),
    [id]
  );
  const patch = (f: (d: TalkDetailResponse) => Partial<TalkDetailResponse>) => setD((x) => x && { ...x, ...f(x) });

  const onMessage = useCallback((m: any) => {
    if (m.type === "sync" || m.type === "finished") {
      setPct(0);
      setDrafts({});
      // If the talk was already preloaded, defer the initial sync refresh until zoomIn finishes
      // so React doesn't re-render the entire note tree mid-animation.
      if (m.type === "sync" && zooming.current && d) {
        pendingSync.current = true;
      } else {
        load();
      }
    } else if (m.type === "talk") patch(() => ({ talk: m.talk }));
    else if (m.type === "progress") setPct(m.pct);
    else if (m.type === "transcript") patch(() => ({ sentences: m.sentences }));
    else if (m.type === "interim") setInterim(m.text);
    else if (m.type === "sentence") {
      setInterim("");
      patch((x) => ({ sentences: [...x.sentences, m.sentence] }));
    } else if (m.type === "note_stream") {
      const id = String(m.id || "");
      if (!id) return;
      const next: LiveDraft = {
        op: m.op === "replace" ? "replace" : "add",
        id,
        sectionId: String(m.sectionId || "s1"),
        sectionTitle: m.sectionTitle || undefined,
        title: m.title || undefined,
        topic: m.topic || undefined,
        ui: String(m.ui || ""),
        sources: Array.isArray(m.sources) ? m.sources : undefined,
      };
      // Several sections may stream at once (the full-talk rewrite runs two section workers).
      setDrafts((cur) => ({ ...cur, [id]: next }));
    } else if (m.type === "note_stream_end") {
      const id = m.id === undefined || m.id === null ? null : String(m.id);
      setDrafts((cur) => {
        if (id === null) return Object.keys(cur).length ? {} : cur;
        if (!(id in cur)) return cur;
        const next = { ...cur };
        delete next[id];
        return next;
      });
    } else if (m.type === "note") {
      // A live-note block was committed: keep showing the live note (and its streaming drafts).
      patch((x) => ({
        liveNote: m.note,
        finalNote: x.talk.status === "ready" ? m.note : x.finalNote,
      }));
    } else if (m.type === "draft") {
      // The rewrite plan / a completed section. Drop streaming drafts of blocks that are now real.
      const done = new Set<string>((m.note?.blocks ?? []).map((b: any) => String(b.id)));
      setDrafts((cur) => {
        let changed = false;
        const next: Record<string, LiveDraft> = {};
        for (const [key, val] of Object.entries(cur)) {
          if (done.has(key) || done.has(val.id)) {
            changed = true;
            continue;
          }
          next[key] = val;
        }
        return changed ? next : cur;
      });
      patch((x) => ({ draftNote: m.note, talk: m.talk ?? x.talk }));
    } else if (m.type === "question_saved") patch((x) => ({ questions: [...x.questions, m.question] }));
  }, [load]);

  // Keep the page pinned to the newest content while the reader is at the bottom. If they scroll up,
  // leave their place alone and show the "new updates" button instead.
  const lastScroll = useRef({ y: 0, h: 0 });
  const programmaticUntil = useRef(0);
  useEffect(() => {
    let userUpAt = 0;
    let scrollbarDrag = false;
    let touchY = 0;
    const markUp = () => {
      userUpAt = performance.now();
    };
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) markUp();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home" || (e.key === " " && e.shiftKey)) markUp();
    };
    const onTouchStart = (e: TouchEvent) => {
      touchY = e.touches[0]?.clientY ?? 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? touchY;
      if (y > touchY + 2) markUp();
      touchY = y;
    };
    const onPointerDown = (e: PointerEvent) => {
      // Native scrollbar on the right edge.
      if (e.clientX >= innerWidth - 22) scrollbarDrag = true;
    };
    const onPointerUp = () => {
      scrollbarDrag = false;
    };
    const onScroll = () => {
      const doc = document.documentElement;
      const h = doc.scrollHeight;
      const y = scrollY;
      const prev = lastScroll.current;
      const near = h - innerHeight - y <= 100;
      // Layout swaps (split → final note) and browser scroll anchoring can move scrollY on their
      // own. Only an explicit upward gesture (wheel/touch/keyboard/scrollbar) turns auto-follow off.
      const userUp = performance.now() - userUpAt < 1200 || (scrollbarDrag && y < prev.y);
      const programmatic = Date.now() < programmaticUntil.current && y >= prev.y - 1;
      lastScroll.current = { y, h };
      if (near) {
        followRef.current = true;
        setNewCards(0);
      } else if (userUp && !programmatic) {
        followRef.current = false;
      }
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("wheel", onWheel, { passive: true });
    addEventListener("keydown", onKey);
    addEventListener("touchstart", onTouchStart, { passive: true });
    addEventListener("touchmove", onTouchMove, { passive: true });
    addEventListener("pointerdown", onPointerDown, true);
    addEventListener("pointerup", onPointerUp, true);
    return () => {
      removeEventListener("scroll", onScroll);
      removeEventListener("wheel", onWheel);
      removeEventListener("keydown", onKey);
      removeEventListener("touchstart", onTouchStart);
      removeEventListener("touchmove", onTouchMove);
      removeEventListener("pointerdown", onPointerDown, true);
      removeEventListener("pointerup", onPointerUp, true);
    };
  }, []);

  const pinBottom = useCallback(() => {
    const doc = document.documentElement;
    const top = doc.scrollHeight - innerHeight;
    if (top > 0 && Math.abs(scrollY - top) > 1) scrollTo({ top, behavior: "instant" });
  }, []);

  // Any height change in the note (including an Intelligent UI block streaming inside itself) keeps
  // the bottom pinned while auto-follow is on. ResizeObserver runs before paint, so pin synchronously.
  useEffect(() => {
    if (!active) return;
    const el = article.current;
    const targets: Element[] = [document.body];
    if (el) targets.push(el);
    const ro = new ResizeObserver(() => {
      if (followRef.current && activeRef.current) pinBottom();
    });
    targets.forEach((t) => ro.observe(t));
    return () => ro.disconnect();
  }, [active, pinBottom]);

  // Count newly committed/streaming blocks. Only show the button when the reader had scrolled up.
  useEffect(() => {
    const ids = new Set<string>();
    for (const b of note?.blocks ?? []) ids.add(b.id);
    for (const dr of draftList) ids.add(dr.id);
    if (!ids.size) return;
    if (!seenIds.current) {
      seenIds.current = ids;
      return;
    }
    let added = 0;
    for (const id of ids) if (!seenIds.current.has(id)) added++;
    seenIds.current = ids;
    if (added > 0 && !followRef.current) setNewCards((n) => n + added);
  }, [note, draftList]);

  useEffect(() => {
    if (!recorder) {
      const w = watch(id, onMessage);
      return () => w.close();
    }
    load();
    recorder.onMessage = onMessage;
    recorder.onTrouble = setTrouble;
    recorder.onStopped = (why) => stopped(recorder, why);
    const t = setInterval(() => setNow(recorder.elapsedMs), 200);
    return () => clearInterval(t);
  }, [id, recorder, onMessage, load]);

  useEffect(() => {
    if (title.current && document.activeElement !== title.current) title.current.textContent = d?.talk.title ?? "";
    document.title = d?.talk.title ?? "AnchorNote";
    return () => void (document.title = "AnchorNote");
  }, [d?.talk.title]);

  // ---------- recording ----------
  async function finish() {
    if (!recorder || saving) return;
    setSaving(true);
    setScript(false);
    setMics(null);
    await recorder.stop();
    setTrouble(null);
    setInterim("");
    setNow(0);
    setSaving(false);
    onRecorded();
  }

  function stopped(r: Recorder, why: Stopped) {
    beep();
    const t = fmt(r.elapsedMs);
    const end = { label: T.finish, run: finish };
    const again = async (go: () => Promise<void>) => {
      try {
        await go();
      } catch (e) {
        if (why === "mic") dialog({ icon: "mic-off", title: (e as RecError).code === "denied" ? T.denied : T.noMic, text: T.savedUntil(t), actions: [end, { label: T.tryAgain, run: () => again(go) }] });
        else stopped(r, why);
      }
    };
    if (why === "disk") dialog({ icon: "hard-drive", title: T.disk, text: T.diskText(t), actions: [end] });
    else if (why === "mic") dialog({ icon: "mic-off", title: T.unplugged, text: T.savedUntil(t), actions: [end, { label: T.otherMic, run: () => again(() => r.changeMic()) }] });
    else dialog({ icon: "volume-x", title: T.sysEnded, text: T.savedUntil(t), actions: [end, { label: T.shareAgain, run: () => again(() => r.shareAgain()) }] });
  }

  const pickMic = async () => setMics((await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === "audioinput" && x.deviceId !== "default"));

  const leaving = useRef(false);
  async function back() {
    if (leaving.current) return;
    leaving.current = true;
    const pageEl = article.current?.parentElement;
    if (pageEl) pageEl.style.pointerEvents = "none";
    onLeaving?.();
    if (article.current) await zoomOut(article.current, id);
    onBack();
  }
  function leave() {
    if (!recorder) return back();
    if (saving) return;
    dialog({ icon: "mic", calm: true, title: T.stillRecording, text: T.stillRecordingText, actions: [{ label: T.keepRecording }, { label: T.stopAndSave, run: finish }] });
  }

  // ---------- playback ----------
  const play = useCallback((ms: number, spot?: Spot) => {
    const v = video.current;
    if (!v || live) return;
    v.currentTime = ms / 1000;
    setNow(ms);
    v.play().catch(() => {});
    if (spot) {
      followRef.current = false;
      spot.el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [live]);
  const toggle = () => (playing ? video.current?.pause() : video.current?.play().catch(() => {}));
  const playAt = (ms: number) => play(ms, spotAt(spots.current, ms));

  /** Scroll the note to a block and flash it once, for links from the question panel. */
  const showBlock = (bid: string) => {
    const el = article.current?.querySelector<HTMLElement>(`[data-b="${bid}"]`);
    if (!el) return;
    followRef.current = false;
    el.scrollIntoView({ block: "center", behavior: reduced() ? "instant" : "smooth" });
    if (!reduced()) el.animate([{ background: "var(--q-soft)" }, { background: "var(--q-soft)", offset: 0.7 }, {}], 1600);
  };

  // Picking blocks: the note shows which blocks can be clicked and which are already quoted.
  useEffect(() => {
    document.body.classList.toggle("picking", picking);
    return () => document.body.classList.remove("picking");
  }, [picking]);
  useEffect(() => {
    article.current?.querySelectorAll<HTMLElement>("[data-b]").forEach((b) => b.classList.toggle("quoted", quoted.includes(b.dataset.b!)));
  }, [quoted, note]);

  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => video.current && setNow(video.current.currentTime * 1000), 100);
    return () => clearInterval(t);
  }, [playing]);

  useEffect(() => {
    const el = live || now === 0 ? null : spotAt(spots.current, now)?.el ?? null;
    if (el !== lit.current) {
      lit.current?.classList.remove("playing");
      el?.classList.add("playing");
      lit.current = el;
    }
    rail.current?.drawMap();
  }, [now, live, note, d?.questions, uiEpoch]);

  // ---------- layout ----------
  const settle = useCallback(() => {
    // Where the note sits in the layout, ignoring any motion it is in, so the bar never shrinks with it.
    const el = article.current;
    if (el && bar.current) {
      bar.current.style.left = `${el.offsetLeft + el.offsetWidth / 2 - scrollX}px`;
      bar.current.style.setProperty("--note", `${el.offsetWidth + 24}px`);
    }
    const secs = [...(article.current?.querySelectorAll<HTMLElement>("[data-sec]") ?? [])];
    const atEnd = innerHeight + scrollY > document.documentElement.scrollHeight - 4 && scrollY > 0;
    const cur = atEnd ? secs.at(-1) : secs.filter((s) => s.getBoundingClientRect().top <= innerHeight * 0.35).at(-1) ?? secs[0];
    railData.current.section = cur?.dataset.sec ?? "";
    setSection(railData.current.section);
    rail.current?.drawMap();
  }, []);

  useEffect(() => {
    if (!d) return;
    // The overview draws the whole note once; that waits until the note's own first frames are out.
    let r: Rail | null = null;
    let raf = 0;
    const onScroll = () => (raf ||= requestAnimationFrame(() => ((raf = 0), settle())));
    const start = () => {
      r = new Rail(article.current!, stage.current!, mini.current!, map.current!, miniLens.current!, railHandle.current!, grip.current!, () => railData.current, {
        play: (ms, spot) => actions.current.play(ms, spot),
        seek: (ms) => {
          // While scrubbing only move the clock/overview; seeking the media element on every pointer
          // event stutters, so the real seek happens once on release.
          setNow(ms);
        },
        ask: () => actions.current.ask(),
        tip: (e, t, color) => setTip(e && t ? { x: e.clientX, y: e.clientY, text: t, color } : null),
      });
      rail.current = r;
      settle();
      r.refresh();
      if (stage.current && !reduced()) {
        stage.current.animate(
          [
            { opacity: 0, translate: "14px 0" },
            { opacity: 1, translate: "0 0" },
          ],
          { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }
    };
    const wait = "requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 260 }) : setTimeout(start, 120);
    addEventListener("scroll", onScroll, { passive: true });
    addEventListener("resize", onScroll);
    return () => {
      if ("cancelIdleCallback" in window) cancelIdleCallback(wait as number);
      else clearTimeout(wait as number);
      r?.destroy();
      rail.current = null;
      removeEventListener("scroll", onScroll);
      removeEventListener("resize", onScroll);
    };
  }, [!d, settle]);

  // When a talk starts working (import, recording, rewrite), start auto-follow only if the reader is
  // actually at the bottom right now. This keeps an existing long note from jumping when re-rewritten.
  const wasActive = useRef(false);
  const finishPin = useRef(false);
  useLayoutEffect(() => {
    if (active && !wasActive.current) {
      const doc = document.documentElement;
      followRef.current = doc.scrollHeight - innerHeight - scrollY <= 100;
      lastScroll.current = { y: scrollY, h: doc.scrollHeight };
      finishPin.current = false;
    } else if (!active && wasActive.current) {
      // The split view collapses into the final note layout: keep following through that swap.
      if (followRef.current) finishPin.current = true;
    }
    wasActive.current = active;
  }, [active]);

  // React layout changes (a new block, draft, section, or sentence) pin the bottom synchronously,
  // before the browser paints, so growing content above never pushes the newest block out of view.
  useLayoutEffect(() => {
    if ((activeRef.current || finishPin.current) && followRef.current) pinBottom();
  }, [note, draftList, d?.sentences.length, interim, working, split, uiEpoch, pinBottom]);

  useLayoutEffect(() => {
    if (!article.current) return;
    spots.current = spotsNote ? collectSpots(article.current, spotsNote, d!.sentences) : [];
    railData.current.spots = spots.current;
    settle();
    rail.current?.refresh();
    if (!note || live || working) return;
    const t = setTimeout(() => rail.current && stage.current?.clientWidth && rail.current.thumb().then((b) => b && api.thumb(id, b)).catch(() => {}), 900);
    return () => clearTimeout(t);
  }, [note, spotsNote, d?.sentences.length, live, working, uiEpoch, split, settle]);

  // Opening questions: the panel, the note and the bottom bar all start moving in the same frame, on the
  // same spring. The outline and the overview are pinned where they are and fade out as the note leaves
  // them behind. Closing runs the other way, on the quicker closing spring.
  const side = () => [...document.querySelectorAll<HTMLElement>("#page > .left nav, #page > .rail")];
  function setAsk(open: boolean) {
    const el = [...(article.current?.querySelectorAll(".blk, .script p") ?? [])].find((b) => b.getBoundingClientRect().bottom > 80);
    anchor.current = el ? { el, top: el.getBoundingClientRect().top } : null;
    setTip(null);
    if (open)
      side().forEach((x) => {
        const r = x.getBoundingClientRect();
        Object.assign(x.style, { position: "fixed", left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: "0", pointerEvents: "none" });
        x.inert = true;
        animate(x, { opacity: 0 }, spring("microInteraction"));
      });
    setAsking(open);
    setLayout(open);
  }
  const moved = useRef(false);
  useLayoutEffect(() => {
    const parts = [article.current, document.querySelector<HTMLElement>("#page > .left .btns"), bar.current].filter((x): x is HTMLElement => !!x);
    const before = parts.map((x) => x.getBoundingClientRect());
    document.body.classList.toggle("asking", layout);
    if (!layout) side().forEach((x) => (["position", "left", "top", "width", "height", "margin", "pointer-events"].forEach((k) => x.style.removeProperty(k)), (x.inert = false)));
    const a = anchor.current;
    if (a) scrollBy({ top: a.el.getBoundingClientRect().top - a.top, behavior: "instant" });
    settle();
    if (moved.current) {
      const how = spring(layout ? PANE_OPEN : PANE_CLOSE);
      parts.forEach((x, i) => {
        const r = x.getBoundingClientRect();
        const dx = before[i].left - r.left;
        const dy = x === bar.current ? 0 : before[i].top - r.top;
        // Transforms only, so the browser can run it off the main thread even while recording.
        if (dx || dy) animate(x, { x: [dx, 0], y: [dy, 0] }, how);
      });
      if (!layout) side().forEach((x) => animate(x, { opacity: [0, 1], x: [24, 0] }, spring(PANE_CLOSE, 0.08)));
    }
    moved.current = true;
    rail.current?.refresh();
  }, [layout, settle]);
  useEffect(() => () => document.body.classList.remove("asking"), []);

  // The note grows out of its thumbnail on the list from the first frame, while the talk is still loading.
  useLayoutEffect(() => {
    const el = article.current;
    if (!el) return;
    let alive = true;
    zooming.current = true;
    zoomIn(el, id).then((done) => {
      zooming.current = false;
      if (!alive) return;
      if (done) settle();
      if (pendingSync.current) {
        pendingSync.current = false;
        load();
      }
    });
    return () => {
      alive = false;
      zooming.current = false;
      cancelZoom(el);
    };
  }, []);

  const actions = useRef({ play, ask: () => setAsk(true) });
  actions.current = { play, ask: () => setAsk(true) };

  // The transcript and the microphone list close on a press anywhere outside the bottom bar.
  useEffect(() => {
    if (!script && !mics) return;
    const away = (e: PointerEvent) => !bar.current?.contains(e.target as Node) && (setScript(false), setMics(null));
    addEventListener("pointerdown", away, true);
    return () => removeEventListener("pointerdown", away, true);
  }, [script, mics]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog[open], .popwrap [aria-expanded=true], .menu.floating")) {
        if (t.closest("input, textarea, [contenteditable]")) t.blur();
        else if (picking) setPicking(false);
        else if (script || mics) (setScript(false), setMics(null));
        else if (asking) setAsk(false);
        else leave();
      }
      if (e.code === "Space" && !live && !t.closest("input, textarea, button, select, summary, [contenteditable]")) {
        e.preventDefault();
        toggle();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  // ---------- pointing at parts of the note ----------
  // The note itself never changes under the pointer: no colour, no tooltip, nothing that looks
  // clickable. Only the overview on the right shows which part the pointer is on and when it was said.
  const partOf = (e: React.MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-s], .blk");
    return spots.current.find((s) => s.el === el) ?? spots.current.find((s) => s.el === el?.closest(".blk"));
  };
  const linkTranscript = (el: Element | null) => {
    const lines = transcriptList.current;
    if (!lines) return;
    lines.querySelectorAll(".lt-line.linked").forEach((x) => x.classList.remove("linked"));
    const bid = el?.closest<HTMLElement>("[data-b]")?.dataset.b;
    if (!bid) return;
    const block = note?.blocks.find((b) => b.id === bid);
    const draft = draftList.find((x) => x.id === bid);
    const ranges = (block?.sources ?? draft?.sources ?? [])
      .map((s) => s.sentences)
      .filter((r): r is [number, number] => Array.isArray(r) && r.length === 2);
    if (!ranges.length) return;
    lines.querySelectorAll<HTMLElement>(".lt-line[data-sid]").forEach((line) => {
      const sid = Number(line.dataset.sid);
      if (ranges.some(([a, b]) => sid >= Math.min(a, b) && sid <= Math.max(a, b))) line.classList.add("linked");
    });
  };
  function point(spot?: Spot, e?: React.MouseEvent) {
    let el = live ? null : spot?.el ?? null;
    const prev = hover.current;
    // Between two lines of one part the pointer briefly lands on the block; keep the part, so the
    // overview does not flicker while the pointer moves inside it.
    if (el && prev && e && el !== prev && el.contains(prev)) {
      const r = prev.getBoundingClientRect();
      if (e.clientY > r.top - 16 && e.clientY < r.bottom + 16) el = prev;
    }
    if (el === prev) return;
    hover.current = el;
    railData.current.hover = el;
    rail.current?.drawMap();
    linkTranscript(el);
  }
  const dropTip = () => (saved.set("rightClick", true), setTipSeen(true));
  useEffect(() => {
    if (tipSeen || recorder) return;
    const shown = saved.get<string[]>("rightClickShown", []);
    if (!shown.includes(id)) saved.set("rightClickShown", [...shown, id]);
  }, [id, tipSeen, recorder]);

  // ---------- bottom bar ----------
  const sentences = d?.sentences ?? [];
  const at = live ? sentences.length - 1 : sentences.findLastIndex((s) => s.startMs <= now);
  const caption = live ? interim || sentences.at(-1)?.text || T.listening : now > 0 ? sentences[at]?.text ?? "" : T.transcript;
  const scriptBox = useRef<HTMLDivElement>(null);
  const outline = useRef<HTMLElement>(null);
  useFade(scriptBox, script);
  useFade(outline, !!d);
  useEffect(() => {
    const b = scriptBox.current;
    const el = b?.querySelectorAll<HTMLElement>("button")[at];
    if (b && el) b.scrollTop = el.offsetTop - b.clientHeight / 2;
  }, [at, script]);

  const failed = !recorder && status === "error";
  const alert: [string, string, string] | null =
    saving && trouble === "server" ? ["yel", "server-off", T.serverWait]
    : live && trouble ? ALERTS[trouble]
    : failed ? ["yel", "circle-alert", d!.talk.errorMessage === "no-speech" ? T.noSpeech : T.failed] : null;
  const step = stepText(d?.talk.progress);
  const share = stepShare(d?.talk.progress);
  const waiting = saving ? T.saving : working ? step ?? (status === "generating" ? `${T.writing}${pct ? ` ${pct}%` : ""}` : status === "transcribing" ? T.transcribing : T.listening) : "";

  if (!d && down) return <main id="home"><ServerDown /></main>;
  // Until the talk has loaded, the page is drawn empty around the thumbnail, which is already growing.
  const v = d ?? stub(id);
  const pic = origin(id)?.pic;
  return (
    <>
      <PageFade />
      <div id="page" className={split ? "split" : undefined}>
        <aside className="left">
          <div className="btns">
            <button className="round" data-glass-host="" aria-label={T.back} title={T.back} onClick={leave}>
              <Glass />
              <Icon n="arrow-left" />
            </button>
            {!recorder && !working && (
              <Popover icon="ellipsis" label={T.more} cls="menu">
                {(close) => {
                  const item = (icon: string, label: string, run: () => void, cls = "") => (
                    <button className={cls} onClick={() => (close(), run())}>
                      <Icon n={icon} />
                      {label}
                    </button>
                  );
                  return (
                    <>
                      {v.finalNote && item("refresh-cw", T.again, () =>
                        dialog({ icon: "refresh-cw", calm: true, title: T.againAsk, text: T.againWhat, actions: [{ label: T.cancel }, { label: T.again, run: () => api.rewrite(id, true) }] }))}
                      {item("trash-2", T.del, () =>
                        dialog({ icon: "trash-2", danger: true, title: T.delAsk, text: T.delWhat, actions: [{ label: T.cancel }, { label: T.del, run: () => api.remove(id).then(onBack) }] }), "del")}
                    </>
                  );
                }}
              </Popover>
            )}
          </div>
          {split ? (
            <LiveTranscript
              sentences={sentences}
              interim={interim}
              live={live}
              status={status}
              asrProgress={asrProgress}
              listRef={transcriptList}
              usedRanges={draftRanges}
            />
          ) : (
            <nav ref={outline} aria-label={T.outline}>
              {note?.sections.map((s) => (
                <a
                  key={s.id}
                  href={location.hash}
                  className={s.id === section ? "on" : ""}
                  onClick={(e) => (
                    e.preventDefault(),
                    (followRef.current = false),
                    article.current!.querySelector(`[data-sec="${s.id}"]`)?.scrollIntoView()
                  )}
                >
                  {s.title}
                </a>
              ))}
            </nav>
          )}
        </aside>

        <main
          id="note"
          ref={article}
          onClickCapture={(e) => {
            // While picking, a click on a block quotes it (or takes it back) instead of anything else.
            if (!picking) return;
            const b = (e.target as Element).closest<HTMLElement>("[data-b]");
            if (!b) return;
            e.preventDefault();
            e.stopPropagation();
            const bid = b.dataset.b!;
            setQuoted((q) => (q.includes(bid) ? q.filter((x) => x !== bid) : [...q, bid]));
          }}
          onMouseMove={(e) => point(partOf(e), e)}
          onMouseLeave={() => point()}
          onContextMenu={(e) => {
            if (live) return;
            const s = partOf(e);
            const said = (e.target as Element).closest<HTMLElement>("[data-ms]");
            if (!s && !said) return;
            e.preventDefault();
            play(s ? s.start : Number(said!.dataset.ms));
            if (!tipSeen) dropTip();
          }}
        >
          <div className="title-wrap">
            <h1
              ref={title}
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              spellCheck={false}
              title={T.editTitle}
              onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), e.currentTarget.blur())}
              onBlur={(e) => {
                const t = e.currentTarget.textContent!.trim();
                if (!t) e.currentTarget.textContent = v.talk.title;
                else if (t !== v.talk.title) {
                  patch((x) => ({ talk: { ...x.talk, title: t } }));
                  api.rename(id, t).catch(() => {});
                }
              }}
            />
          </div>
          <AnimatePresence initial={false}>
            {!tipSeen && !recorder && !split && (blocks > 0 || sentences.length > 0) && (
              <motion.div
                className="tipwrap"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={spring("layout")}
              >
                <div className="tip">
                  <Icon n="mouse-right" />
                  {T.rightClick}
                  <button className="round" data-glass-host="" aria-label={T.gotIt} title={T.gotIt} onClick={dropTip}>
                    <Glass />
                    <Icon n="x" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
          {live && !blocks && (
            <motion.div className="listen" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring(POP)}>
              <Waves source={recorder.wave} bands={18} bar={7} gap={6} color="#008C9A" cls="bigwave" />
              <p>{T.listenHint}</p>
            </motion.div>
          )}
          {(working || saving) && !note && !sentences.length && (
            <div className="listen">
              <Icon n="loader-circle" />
            </div>
          )}
          <AnimatePresence>
            {!d && pic && <motion.img key="fly" className="flyimg" src={pic} alt="" exit={{ opacity: 0, transition: { duration: 0.15, ease: "easeOut" } }} />}
          </AnimatePresence>
          {split && !shownNote && !(live && !blocks) ? (
            <motion.div className="live-note-wait" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring(POP)}>
              <div className="lnw-stack" aria-hidden="true">
                <i /><i /><i />
              </div>
              <p>{sentences.length || interim ? (status === "generating" ? T.notePlanning : T.noteDrawing) : T.noteWaiting}</p>
              <span>{T.noteStreamHint}</span>
            </motion.div>
          ) : null}
          {shownNote ? (
            <Note note={shownNote} sentences={sentences} onUiRendered={uiRendered} drafts={draftList} />
          ) : !split && !live && sentences.length > 0 ? (
            <Script sentences={sentences} />
          ) : null}
          {/* While recording, three dots under the last block say the note is still growing. */}
          <AnimatePresence>
            {live && blocks > 0 && (
              <motion.div key="more" className="more-coming" role="status" aria-label={T.moreComing} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring(POP)}>
                <i /><i /><i />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <aside className="rail">
          <div id="stage" ref={stage}>
            <div className="minibox">
              <canvas ref={mini} role="img" aria-label={T.thumb} />
            </div>
            <svg ref={map} aria-label={T.map} />
            <div ref={miniLens} className="mini-lens" data-glass-host="">
              <GlassLayer
                material="clear"
                tint={0.04}
                backdrop="#stage"
                swell={false}
                pull={false}
                except=".mini-lens, .rail-handle"
                optics={{
                  tintColor: "#FFFFFF",
                  refraction: 0.7,
                  clearBlur: 0.2,
                  clearBlurEdge: 1.2,
                  borderColor: "#14212B",
                  borderAlpha: 0.22,
                  borderWidth: 1.5,
                  shadow: 0.24,
                  inner: 0.16,
                }}
              />
            </div>
            <div ref={railHandle} className="rail-handle hit grab" data-bar="" data-handle="" data-glass-host="">
              <GlassLayer
                material="clear"
                tint={0.2}
                pull={false}
                slack={{ y: 700, fixedWidth: true }}
                except=".mini-lens, .rail-handle"
                optics={{
                  tintColor: "#F4F6F8",
                  refraction: 0.65,
                  borderColor: "#14212B",
                  borderAlpha: 0.16,
                  borderWidth: 1,
                  shadow: 0.3,
                  inner: 0.2,
                }}
              />
              <span className="rail-grip-lines" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>
            <div ref={grip} className="grip" />
          </div>
          {!recorder && v.talk.status !== "recording" && (
            // The video grows out of the bottom of the column, and the overview makes room as it does.
            <motion.div
              className="vidbox"
              initial={false}
              animate={{ height: picture ? "auto" : 0, opacity: picture ? 1 : 0 }}
              transition={spring("layout")}
            >
              <video
                ref={video}
                src={`/api/talks/${id}/media`}
                preload="metadata"
                playsInline
                // Right after a recording the file is still being written; try again shortly.
                onError={(e) => { const v = e.currentTarget; setTimeout(() => v.isConnected && v.load(), 1500); }}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
              />
            </motion.div>
          )}
        </aside>
      </div>

      <div id="bar" ref={bar}>
        {/* The transcript and the microphone list rise from behind the bar, full width, and grow taller. */}
        <AnimatePresence>
          {script && (
            <Morph id="script" key="script" glass={card} innerRef={scriptBox} from="under">
              {sentences.map((s, i) => (
                <button key={s.id} className={i === at ? "now" : ""} onClick={() => playAt(s.startMs)}>
                  {s.text}
                </button>
              ))}
            </Morph>
          )}
          {mics && (
            <Morph id="script" key="mics" glass={card} from="under">
              {mics.map((m) => (
                <button key={m.deviceId} onClick={() => (setMics(null), recorder?.changeMic(m.deviceId).catch(() => {}))}>
                  {m.label}
                </button>
              ))}
            </Morph>
          )}
        </AnimatePresence>
        <div className={`in ${alert?.[0] ?? ""}`} data-glass-host="">
          {/* An alert colours the bar: tinted glass in that colour instead of the dark clear glass. */}
          {alert ? <GlassLayer key="alert" material="tinted" swell={false} pull={false} /> : <GlassLayer key="dark" {...dark} swell={false} pull={false} />}
          {saving ? (
            <span className="round big"><Icon n="loader-circle" /></span>
          ) : live ? (
            <button className="round big stop" data-glass-host="" aria-label={T.stop} title={T.stop} onClick={finish}><Glass /><Icon n="square" /></button>
          ) : (
            <button className="round big" data-glass-host="" aria-label={playing ? T.pause : T.play} title={playing ? T.pause : T.play} onClick={toggle}>
              <Glass />
              <Icon n={playing ? "pause" : "play"} />
            </button>
          )}
          <span className="time">{fmt(now)}</span>
          {live && trouble !== "silent" && <Waves source={recorder.wave} bands={7} bar={3} gap={3} color={alert ? "#14212B" : "#fff"} cls="wave" />}
          {alert ? (
            <div className="alert" role="alert">
              <Icon n={alert[1]} />
              <span>{alert[2]}</span>
              {live && trouble === "silent" && recorder && <button className="pill only" data-glass-host="" onClick={pickMic}><Glass />{T.changeMic}</button>}
              {failed && v.talk.errorMessage !== "no-speech" && <button className="pill only" data-glass-host="" onClick={() => api.rewrite(id, false).then(load)}><Glass />{T.retry}</button>}
            </div>
          ) : waiting ? (
            <span className="cap busy" role="status">
              {!saving && <Icon n="loader-circle" />}
              {waiting}
              {share !== null && (
                <span className="meter">
                  <motion.i initial={false} animate={{ scaleX: Math.max(0.03, share) }} transition={spring("layout")} />
                </span>
              )}
            </span>
          ) : (
            <button className="cap" title={T.transcript} aria-expanded={script} onClick={() => setScript(!script)}>{caption}</button>
          )}
          {!recorder && v.talk.hasVideo && !asking && (
            <button className={`round ${picture ? "on" : ""}`} data-glass-host="" aria-label={T.picture} title={T.picture} aria-pressed={picture} onClick={() => setPicture(!picture)}>
              <Glass />
              <Icon n="video" />
            </button>
          )}
          {!saving && !alert && (
            <button
              className="pill askb"
              data-glass-host=""
              aria-pressed={asking}
              onClick={() => (asking ? (setPicking(false), setAsk(false)) : setAsk(true))}
            >
              <Glass />
              <Icon n={asking ? "x" : "message-circle"} />
              {asking ? T.close : T.ask}
            </button>
          )}
        </div>
      </div>

      <AnimatePresence>
        {newCards > 0 && (
          <motion.button
            key="new-cards"
            className="pill new-cards"
            data-glass-host=""
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={spring(POP)}
            onClick={() => {
              followRef.current = true;
              setNewCards(0);
              const js = reduced();
              if (!js) programmaticUntil.current = Date.now() + 1400;
              scrollTo({ top: document.documentElement.scrollHeight, behavior: js ? "instant" : "smooth" });
            }}
          >
            <Glass />
            {T.newCards(newCards)}
            <Icon n="arrow-down" />
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {asking && (
          <Ask
            key="ask"
            talkId={id}
            live={live}
            now={() => recorder?.elapsedMs ?? now}
            old={v.questions}
            onPlay={playAt}
            onClose={() => (setPicking(false), setAsk(false))}
            quoted={quoted}
            setQuoted={setQuoted}
            picking={picking}
            onPick={setPicking}
            blockName={(bid) => {
              const b = note?.blocks.find((x) => x.id === bid);
              return b && (b.topic || b.title);
            }}
            onShowBlock={showBlock}
          />
        )}
      </AnimatePresence>
      {/* The label on the talk bar rises in under the pointer and fades a moment after the pointer leaves. */}
      <AnimatePresence>
        {tip && (
          <motion.div
            key="tip"
            className="tipbox"
            style={{ left: Math.min(tip.x + 16, innerWidth - 320), top: tip.y + 18 }}
            initial={{ opacity: 0, y: 8, clipPath: "inset(0 60% 0 0 round 15px)" }}
            animate={{ opacity: 1, y: 0, clipPath: "inset(0 0% 0 0 round 0px)", transition: spring(POP) }}
            exit={{ opacity: 0, y: 4, transition: spring(POP_BACK) }}
          >
            <div className="mousetip">
              {tip.color ? <i style={{ background: tip.color }} /> : tip.text.match(/^\d+:\d+$/) && <Icon n="play" />}
              {tip.text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
