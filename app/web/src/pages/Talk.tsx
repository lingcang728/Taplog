import { AnimatePresence, animate, motion } from "motion/react";
import { memo, startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, noServer, watch } from "../api";
import { collectSpots, type Spot, spotAt } from "../lib/note";
import { PANE_CLOSE, PANE_OPEN, POP, POP_BACK, reduced, Spring, spring } from "../lib/motion";
import { cancelZoom, origin, takeLoaded, zoomIn, zoomOut } from "../lib/zoom";
import { PageFade, useFade } from "../ui/Fade";
import { Morph } from "../ui/Morph";
import { agentText, type Doing, stepShare, stepText } from "../lib/progress";
import { Rail, type RailData } from "../lib/rail";
import { RecError, type Recorder, type Stopped, type Trouble } from "../lib/recorder";
import { fmt, lang, saved, T } from "../lib/text";
import { NoteStream } from "../lib/stream";
import type { NoteDocument, TalkDetailResponse, TranscriptSentence } from "../types";
import { Ask } from "../ui/Ask";
import { dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { Finale } from "../ui/Finale";
import { Note, OldNoteHint, Script, withStream } from "../ui/Note";
import { Outline } from "../ui/Outline";
import { Popover } from "../ui/Popover";
import { ServerDown } from "../ui/ServerDown";
import { TalkVideo } from "../ui/TalkVideo";
import { Transcript } from "../ui/Transcript";
import { Elapsed, Waiting } from "../ui/Waiting";
import { Waves } from "../ui/Waves";
import { GlassLayer } from "../components/liquid-glass/glass-layer";
import { darkGlass, Glass } from "../ui/Glass";

const ALERTS: Record<Trouble, [color: "red" | "plain", icon: string, text: string]> = {
  silent: ["red", "mic-off", T.silent],
  server: ["plain", "server-off", T.serverGone],
  offline: ["plain", "wifi-off", T.offline],
  auth: ["plain", "key-round", T.asrAuth],
  nokey: ["plain", "key-round", T.asrNoKey],
  failed: ["plain", "captions-off", T.asrFailed],
  sysended: ["plain", "volume-x", T.sysOnlyEnded],
  notes: ["plain", "file-clock", T.notesFailed],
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

const EMPTY: NoteDocument = { version: "live", generatedAt: "", sections: [], blocks: [] };

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

const ScriptButtons = memo(function ScriptButtons({
  sentences,
  at,
  onPlay,
}: {
  sentences: TranscriptSentence[];
  at: number;
  onPlay: (ms: number) => void;
}) {
  const onClick = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      const ms = Number(e.currentTarget.dataset.ms);
      if (Number.isFinite(ms)) onPlay(ms);
    },
    [onPlay],
  );
  return (
    <>
      {sentences.map((s, i) => (
        <button key={s.id} data-ms={s.startMs} className={i === at ? "now" : ""} onClick={onClick}>
          {s.text}
        </button>
      ))}
    </>
  );
});

/** One page for recording and for reading. Only the bottom bar changes. */
export function Talk({ id, recorder, onRecorded, onLeaving, onBack }: { id: string; recorder: Recorder | null; onRecorded: () => void; onLeaving?: () => void; onBack: () => void }) {
  const [d, setD] = useState<TalkDetailResponse | null>(() => takeLoaded(id));
  const [pct, setPct] = useState(0);
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  const [interim, setInterim] = useState("");
  const [doing, setDoing] = useState<Doing>({ since: 0 });
  // The final note has just been finished while someone was watching.
  const [finale, setFinale] = useState<"" | "sign" | "told">("");
  const [mics, setMics] = useState<MediaDeviceInfo[] | null>(null);
  // The blocks being written live outside React state: a new word redraws one block, not the page.
  const [stream] = useState(() => new NoteStream());
  const items = useSyncExternalStore(stream.subscribe, stream.items);
  const [newCards, setNewCards] = useState(0);
  const [asking, setAsking] = useState(false);
  // Note blocks quoted into the next question, and whether the note is waiting for them to be picked.
  const [quoted, setQuoted] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);
  const [script, setScript] = useState(false);
  const [viewMode, setViewMode] = useState<"visual" | "text">("visual");
  // The video starts hidden as a capsule in the right rail; it can open in place or fill the window.
  const [picture, setPicture] = useState(false);
  const [full, setFull] = useState(false);
  const [watching, setWatching] = useState(false);
  const [awayFromTop, setAwayFromTop] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [section, setSection] = useState("");
  // The right-click hint shows at the top of the first few notes someone opens, until they close it.
  const [tipSeen, setTipSeen] = useState(() => {
    const shown = saved.get<string[]>("rightClickShown", []);
    return saved.get("rightClick", false) || (shown.length >= 3 && !shown.includes(id));
  });
  const [layout, setLayout] = useState(false);
  // Defer below-the-fold blocks and overview miniature until the opening zoom lands so the first click frame stays tiny.
  const [settledIn, setSettledIn] = useState(() => !origin(id) || reduced());
  const [uiEpoch, setUiEpoch] = useState(0);
  // Intelligent UI blocks draw asynchronously from their sandbox; coalesce bursts into one recount per frame.
  const uiEpochRaf = useRef(0);
  const uiRendered = useCallback(() => {
    if (uiEpochRaf.current) return;
    uiEpochRaf.current = requestAnimationFrame(() => {
      uiEpochRaf.current = 0;
      setUiEpoch((n) => n + 1);
    });
  }, []);
  useEffect(() => () => cancelAnimationFrame(uiEpochRaf.current), []);
  const [tip, setTip] = useState<{ right: number; y: number; text: string; color?: string } | null>(null);
  // Edge replay affordance: shows teaching copy on first use until first successful play or dismissal, then only a compact play icon.
  const [guideDone, setGuideDone] = useState(() => saved.get("replayGuideDone", false));
  const [edge, setEdge] = useState<{ el: HTMLElement; start: number; anchorRight: number; top: number } | null>(null);
  const edgeHideTimer = useRef<number>(0);
  const edgePinned = useRef(false);
  const edgeTargetEl = useRef<HTMLElement | null>(null);
  // The block the reader was on when the view was switched, and where it stood in the window. `y` is where
  // the page came to rest: still there at the next switch, the reader has not moved, and the block still counts.
  const modeAnchor = useRef<{ bid: string; top: number; y: number; held: boolean } | null>(null);

  const live = !!recorder && !saving;
  const status = d?.talk.status;
  const working = !recorder && (status === "transcribing" || status === "generating" || status === "recording");
  const active = live || working || saving;
  const generating = !recorder && status === "generating";
  // While a note grows, the left column is wide. A recording shows the growing outline there, because its words
  // already run through the bar. A file is heard far faster than that, so its words stand on the left.
  const split = live || (!recorder && (status === "transcribing" || status === "generating"));
  const reading = split && !recorder && d?.talk.sourceType === "import" && !d.finalNote;
  // A recording, an import and "write again" are shown the same way: the newest version there is, with the
  // block being written in it.
  const kept = d ? (status === "ready" || status === "error" ? d.finalNote ?? d.draftNote ?? d.liveNote : d.draftNote ?? d.finalNote ?? d.liveNote) : null;
  const note = useMemo<NoteDocument | null>(
    () => {
      // From the moment the final note is being made, what is there is the old version, before the first new block too.
      const base = generating && kept && kept.version !== "draft" ? { ...kept, blocks: kept.blocks.map((b) => ({ ...b, old: true })) } : kept;
      return base || items.length ? withStream(base ?? EMPTY, stream) : null;
    },
    [kept, items, stream, generating]
  );
  const blocks = note?.blocks.length ?? 0;
  const pen = items.find((x) => !x.queued)?.draft;
  const penRanges = useMemo(() => (pen?.sources ?? []).map((s) => s.sentences), [pen]);

  const article = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const transcriptList = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  // The bar and the card that rises from it are dark clear glass (Liquid Glass UI); its buttons are tinted glass.
  // While a note is written the page moves under the bar all the time; its rim mirrors again once that is over.
  const dark = useMemo(() => {
    const g = darkGlass("--glass-dark-cover", "--glass-bar-frost");
    return live || working ? { ...g, optics: { ...g.optics, mirror: 0 } } : g;
  }, [live || working]);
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
  const seenIds = useRef<Set<string> | null>(null);
  const anchor = useRef<{ el: Element; top: number } | null>(null);

  const railData = useRef<RailData>(null!);
  railData.current = {
    spots: spots.current, section, hover: hover.current, now, live, questions: d?.questions ?? [],
    // Right after a recording the length is not known yet; the last sentence tells enough to keep the lines in place.
    duration: live ? Math.max(5 * 60_000, now) : Math.max(d?.talk.durationMs ?? 0, d?.sentences.at(-1)?.endMs ?? 0) || 1,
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
      if (m.type === "finished") setDoing({ since: 0 });
      // Back after a lost connection: the server sends open blocks again. At the end, the last words finish.
      if (m.type === "sync") stream.reset();
      else stream.finish();
      // If the talk was already preloaded, defer the initial sync refresh until zoomIn finishes
      // so React doesn't re-render the entire note tree mid-animation.
      if (m.type === "sync" && zooming.current && d) {
        pendingSync.current = true;
      } else {
        load();
      }
    } else if (m.type === "talk") patch(() => ({ talk: m.talk }));
    else if (m.type === "work") setDoing({ ...m.work, since: performance.now() - m.ms });
    else if (m.type === "progress") setPct(m.pct);
    else if (m.type === "transcript") patch((x) => ({ sentences: m.sentences, liveNote: m.liveNote ?? x.liveNote }));
    else if (m.type === "interim") setInterim(m.text);
    else if (m.type === "sentence") {
      setInterim("");
      patch((x) => ({ sentences: [...x.sentences, m.sentence] }));
    } else if (m.type === "note_open") stream.open(m.draft, m.text);
    else if (m.type === "note_text") stream.push(m.id, m.text);
    else if (m.type === "note_drop") stream.drop(m.id);
    else if (m.type === "note") {
      patch(() => (m.note.version === "live" ? { liveNote: m.note } : { draftNote: m.note }));
      if (m.done) stream.commit(m.done);
    } else if (m.type === "question_saved") patch((x) => ({ questions: [...x.questions, m.question] }));
  }, [load, stream]);

  // While a note is written the page follows the pen, gliding instead of jumping from line to line. A
  // reader who scrolls is left alone until they come back to the pen, or press the button.
  const following = useRef(true);
  const lastPen = useRef<{ id: string; top: number } | null>(null);
  const penEl = () => article.current?.querySelector<HTMLElement>(".blk.writing") ?? null;
  const mostScroll = () => Math.max(0, document.documentElement.scrollHeight - innerHeight);
  useEffect(() => {
    if (!active) return;
    // Start with the reader at either end of the note; one who is in the middle of reading stays there.
    following.current = scrollY <= 100 || mostScroll() - scrollY <= 100;
    let raf = 0;
    let last = 0;
    let glide: Spring | null = null;
    let backAt = 0;
    const frame = (t: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min(0.05, (t - last) / 1000);
      last = t;
      const el = penEl();
      const r = el?.getBoundingClientRect();
      if (el && r) lastPen.current = { id: el.dataset.b!, top: r.top };
      if (!following.current && r && backAt && t > backAt) {
        backAt = 0;
        if (r.bottom > 0 && r.bottom < innerHeight) (following.current = true), setNewCards(0);
      }
      if (!following.current || !r) return void (glide = null);
      // The line being written stays at about two thirds of the window, clear of the bottom bar.
      const to = Math.max(0, Math.min(mostScroll(), scrollY + r.bottom - innerHeight * 0.68));
      if (!glide && Math.abs(to - scrollY) < 1) return;
      glide ??= new Spring(scrollY, to, ["navigation", { bounce: 0 }]);
      glide.set(to);
      const moving = glide.step(dt);
      scrollTo({ top: glide.value, behavior: "instant" });
      if (!moving) glide = null;
    };
    raf = requestAnimationFrame(frame);
    let touchY = 0;
    const gesture = (down: boolean) => {
      following.current = false;
      // Scrolling down to the pen picks it up again; scrolling up never does.
      backAt = down ? performance.now() + 350 : 0;
    };
    const wheel = (e: WheelEvent) => !(e.target as Element).closest?.(".spoken, .ask") && Math.abs(e.deltaY) > 1 && gesture(e.deltaY > 0);
    const key = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.("input, textarea, [contenteditable]")) return;
      if (["ArrowUp", "PageUp", "Home"].includes(e.key)) gesture(false);
      if (["ArrowDown", "PageDown", "End"].includes(e.key)) gesture(true);
    };
    const touch = (e: TouchEvent) => (touchY = e.touches[0]?.clientY ?? 0);
    const drag = (e: TouchEvent) => {
      const y = e.touches[0]?.clientY ?? touchY;
      if (Math.abs(y - touchY) > 2) gesture(y < touchY);
      touchY = y;
    };
    // The window's own scroll bar, and the overview, which scrolls the page as well.
    const press = (e: PointerEvent) => (e.clientX >= document.documentElement.clientWidth || (e.target as Element).closest?.("#stage")) && gesture(true);
    addEventListener("wheel", wheel, { passive: true });
    addEventListener("keydown", key);
    addEventListener("touchstart", touch, { passive: true });
    addEventListener("touchmove", drag, { passive: true });
    addEventListener("pointerdown", press, true);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("wheel", wheel);
      removeEventListener("keydown", key);
      removeEventListener("touchstart", touch);
      removeEventListener("touchmove", drag);
      removeEventListener("pointerdown", press, true);
    };
  }, [active]);

  // The columns change width when the work is done. Keep the block the reader was looking at where it was.
  const wasActive = useRef(active);
  useLayoutEffect(() => {
    const was = wasActive.current;
    wasActive.current = active;
    const at = lastPen.current;
    if (!was || active || !following.current || !at) return;
    const el = article.current?.querySelector(`[data-b="${at.id}"]`);
    if (el) scrollBy({ top: el.getBoundingClientRect().top - at.top, behavior: "instant" });
  }, [active]);

  // Track whether the reader is scrolled away from the top while the final note is being generated.
  useEffect(() => {
    if (!generating) return void setAwayFromTop(false);
    const check = () => setAwayFromTop(scrollY > 120);
    check();
    addEventListener("scroll", check, { passive: true });
    return () => removeEventListener("scroll", check);
  }, [generating]);

  // Blocks that arrived while the reader was elsewhere in the note.
  useEffect(() => {
    if (!pen) return;
    const seen = (seenIds.current ??= new Set());
    if (seen.has(pen.id)) return;
    seen.add(pen.id);
    if (!following.current) setNewCards((n) => n + 1);
  }, [pen]);
  useEffect(() => {
    if (!active) setNewCards(0);
  }, [active]);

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
  const play = useCallback((ms: number, spot?: Spot): Promise<boolean> => {
    const v = video.current;
    if (!v || live) return Promise.resolve(false);
    v.currentTime = ms / 1000;
    setNow(ms);
    if (spot) {
      following.current = false;
      spot.el.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    return v.play().then(() => true, () => false);
  }, [live]);
  // How fast the talk plays; kept for the next one. Loading a file sets the rate back to the default, hence both.
  const [speed, setSpeed] = useState(() => saved.get("speed", 1));
  useEffect(() => {
    if (video.current) video.current.playbackRate = video.current.defaultPlaybackRate = speed;
  }, [speed, !d, recorder]);
  const toggle = () => (playing ? video.current?.pause() : video.current?.play().catch(() => {}));
  /** Moves the video without starting or stopping it. */
  const seek = (ms: number) => {
    if (video.current) video.current.currentTime = ms / 1000;
    setNow(ms);
  };
  const playAt = useCallback((ms: number) => {
    void play(ms, spotAt(spots.current, ms));
  }, [play]);

  /** Scroll the note to a block and flash it once, for links from the question panel. */
  const showBlock = (bid: string) => {
    const el = article.current?.querySelector<HTMLElement>(`[data-b="${bid}"]`);
    if (!el) return;
    following.current = false;
    el.scrollIntoView({ block: "center", behavior: reduced() ? "instant" : "smooth" });
    if (!reduced()) el.animate([{ background: "var(--main-soft)" }, { background: "var(--main-soft)", offset: 0.7 }, {}], 1600);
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
    // Runs on every frame of a scroll: read first, then write, and write only what changed.
    const el = article.current;
    const secs = [...(el?.querySelectorAll<HTMLElement>("[data-sec]") ?? [])];
    const atEnd = innerHeight + scrollY > document.documentElement.scrollHeight - 4 && scrollY > 0;
    const cur = atEnd ? secs.at(-1) : secs.findLast((s) => s.getBoundingClientRect().top <= innerHeight * 0.35) ?? secs[0];
    if (el && bar.current) {
      // Where the note sits in the layout, ignoring any motion it is in, so the bar never shrinks with it.
      const left = `${el.offsetLeft + el.offsetWidth / 2 - scrollX}px`;
      const width = `${el.offsetWidth - 24}px`;
      if (bar.current.style.left !== left) bar.current.style.left = left;
      if (bar.current.style.getPropertyValue("--note") !== width) bar.current.style.setProperty("--note", width);
    }
    railData.current.section = cur?.dataset.sec ?? "";
    setSection(railData.current.section);
    rail.current?.drawMap();
  }, []);

  useEffect(() => {
    if (!d || !settledIn) return;
    // The overview draws the whole note once; that waits until the note's opening zoom has settled.
    let r: Rail | null = null;
    let raf = 0;
    const onScroll = () => {
      if (hover.current) {
        hover.current = null;
        railData.current.hover = null;
        linkTranscript(null);
      }
      clearEdge();
      raf ||= requestAnimationFrame(() => ((raf = 0), settle()));
    };
    const start = () => {
      r = new Rail(article.current!, stage.current!, mini.current!, map.current!, miniLens.current!, railHandle.current!, grip.current!, () => railData.current, {
        play: (ms, spot) => {
          void actions.current.play(ms, spot);
        },
        seek: (ms) => {
          // While scrubbing only move the clock/overview; seeking the media element on every pointer
          // event stutters, so the real seek happens once on release.
          setNow(ms);
        },
        ask: () => actions.current.ask(),
        tip: (e, t, color) => setTip(e && t ? { ...e, text: t, color } : null),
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
    const wait = "requestIdleCallback" in window ? requestIdleCallback(start, { timeout: 120 }) : setTimeout(start, 40);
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
  }, [!d, settledIn, settle]);

  useLayoutEffect(() => {
    if (!article.current) return;
    spots.current = note ? collectSpots(article.current, note, d!.sentences) : [];
    railData.current.spots = spots.current;
    const at = modeAnchor.current;
    if (at?.held) {
      const target = article.current.querySelector<HTMLElement>(`[data-b="${at.bid}"]`);
      if (target) scrollBy({ top: target.getBoundingClientRect().top - at.top, behavior: "instant" });
      at.y = scrollY;
      // Pictures come back empty and fill in one by one from their sandboxes, each running this again
      // before it is painted. The block is held in place until the last one is drawn.
      if (!target) modeAnchor.current = null;
      else if (!article.current.querySelector(".iu-root:empty")) at.held = false;
    }
    settle();
    rail.current?.refresh();
    if (!note || live || working) return;
    // Skip re-encoding and re-uploading a PNG thumbnail when the saved one is already up to date.
    const noteTime = note.generatedAt ? Date.parse(note.generatedAt) : 0;
    if (d?.talk.thumbAt && (!noteTime || d.talk.thumbAt >= noteTime)) return;
    let idle = 0;
    const t = window.setTimeout(() => {
      const run = () => {
        idle = 0;
        if (rail.current && stage.current?.clientWidth) {
          rail.current.thumb().then((b) => b && api.thumb(id, b)).catch(() => {});
        }
      };
      if ("requestIdleCallback" in window) idle = requestIdleCallback(run, { timeout: 1500 });
      else run();
    }, 1200);
    return () => {
      clearTimeout(t);
      if (idle && "cancelIdleCallback" in window) cancelIdleCallback(idle);
    };
  }, [note, d?.sentences, d?.talk.thumbAt, live, working, uiEpoch, split, viewMode, settle]);

  // The reader's own scroll, click or key ends the hold at once: the page never pulls against them.
  useEffect(() => {
    const release = () => {
      if (modeAnchor.current) modeAnchor.current.held = false;
    };
    const events = ["wheel", "touchmove", "pointerdown", "keydown"] as const;
    events.forEach((e) => addEventListener(e, release, { capture: true, passive: true }));
    return () => events.forEach((e) => removeEventListener(e, release, true));
  }, []);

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
    // `.rail` is hidden while Ask is open, and `#note` keeps its same size when Ask closes:
    // redrawing the map overlay avoids a costly full `drawMini()` DOM walk mid-transition.
    if (!layout) rail.current?.drawMap();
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
      startTransition(() => setSettledIn(true));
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
        if (full) script ? setScript(false) : setFull(false);
        else if (picking) setPicking(false);
        else if (asking) {
          if (t.closest("input, textarea, [contenteditable]")) t.blur();
          setAsk(false);
        } else if (t.closest("input, textarea, [contenteditable]")) t.blur();
        else if (script || mics) (setScript(false), setMics(null));
        else if (playing && !live) toggle();
      }
      if (full && !t.closest(".popwrap") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        seek(Math.max(0, Math.min(d?.talk.durationMs ?? 0, now + (e.key === "ArrowLeft" ? -5000 : 5000))));
      }
      if (e.code === "Space" && !live && !t.closest("input:not([type=range]), textarea, button, select, summary, [contenteditable]")) {
        e.preventDefault();
        toggle();
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });

  // ---------- pointing at parts of the note ----------
  // Hovering any playable paragraph shows an edge replay button beside the paragraph (never covering text
  // or diagrams) and highlights the matching moment in the right-hand overview.
  const partOf = (e: React.MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>("[data-s], .blk");
    if (!el || el.closest(".old")) return undefined;
    return spots.current.find((s) => s.el === el) ?? spots.current.find((s) => s.el === el?.closest(".blk"));
  };
  const linkTranscript = (el: Element | null) => {
    const said = transcriptList.current;
    if (!said) return;
    const bid = el?.closest<HTMLElement>("[data-b]")?.dataset.b;
    const ranges = note?.blocks.find((b) => b.id === bid)?.sources.map((x) => x.sentences) ?? [];
    said.querySelectorAll<HTMLElement>("[data-sid]").forEach((x) => {
      const sid = Number(x.dataset.sid);
      x.classList.toggle("linked", ranges.some(([a, b]) => sid >= a && sid <= b));
    });
  };
  const clearEdge = useCallback(() => {
    if (edgeHideTimer.current) {
      clearTimeout(edgeHideTimer.current);
      edgeHideTimer.current = 0;
    }
    edgePinned.current = false;
    if (edgeTargetEl.current) {
      edgeTargetEl.current.classList.remove("replay-target");
      edgeTargetEl.current = null;
    }
    setEdge(null);
  }, []);
  const scheduleEdgeHide = useCallback(() => {
    if (edgeHideTimer.current || edgePinned.current) return;
    edgeHideTimer.current = window.setTimeout(() => {
      edgeHideTimer.current = 0;
      if (!edgePinned.current) {
        clearEdge();
        if (hover.current) {
          hover.current = null;
          railData.current.hover = null;
          rail.current?.drawMap();
          linkTranscript(null);
        }
      }
    }, 160);
  }, [clearEdge]);
  useEffect(() => clearEdge, [clearEdge, id, asking, full, picking, live, viewMode, note]);

  const canReplay = !live && !saving && !picking && !full && !recorder && status !== "recording" && settledIn;

  function showEdge(el: HTMLElement, start: number) {
    const noteEl = article.current;
    if (!canReplay || !noteEl || !el.isConnected) return clearEdge();
    if (edgeHideTimer.current) {
      clearTimeout(edgeHideTimer.current);
      edgeHideTimer.current = 0;
    }
    const noteRect = noteEl.getBoundingClientRect();
    const padRight = parseFloat(getComputedStyle(noteEl).paddingRight) || 48;
    const contentRight = noteRect.right - padRight;
    const elRect = el.getBoundingClientRect();
    const blkEl = el.closest<HTMLElement>(".blk");
    const blkRight = blkEl ? blkEl.getBoundingClientRect().right : contentRight;
    const anchorRight = Math.max(contentRight, blkRight, elRect.right);

    const minY = 28;
    const maxY = Math.max(minY + 32, innerHeight - 92);
    const visTop = Math.max(elRect.top, minY);
    const visBottom = Math.min(elRect.bottom, maxY);
    if (visBottom < visTop) return clearEdge();
    const rawY = elRect.height <= 96 ? elRect.top + elRect.height / 2 : elRect.top + 36;
    const top = Math.max(minY + 16, Math.min(maxY - 16, Math.max(visTop + 20, Math.min(visBottom - 20, rawY))));

    if (edgeTargetEl.current !== el) {
      edgeTargetEl.current?.classList.remove("replay-target");
      el.classList.add("replay-target");
      edgeTargetEl.current = el;
    }
    setEdge((prev) =>
      prev && prev.el === el && prev.start === start && Math.abs(prev.anchorRight - anchorRight) < 1 && Math.abs(prev.top - top) < 1
        ? prev
        : { el, start, anchorRight, top },
    );
  }

  function point(spot?: Spot, e?: React.MouseEvent) {
    let targetSpot = spot;
    const prev = hover.current;
    // Between two lines of one part the pointer briefly lands on the block; keep the part, so the
    // overview and edge button do not flicker while the pointer moves inside it.
    if (targetSpot && prev && e && targetSpot.el !== prev && targetSpot.el.contains(prev)) {
      const r = prev.getBoundingClientRect();
      if (e.clientY > r.top - 16 && e.clientY < r.bottom + 16) {
        const keptSpot = spots.current.find((s) => s.el === prev);
        if (keptSpot) targetSpot = keptSpot;
      }
    }
    const said = !targetSpot && e ? (e.target as Element).closest<HTMLElement>("[data-ms]") : null;
    const saidMs = said ? Number(said.dataset.ms) : NaN;
    if (e && canReplay && targetSpot) {
      showEdge(targetSpot.el, targetSpot.start);
    } else if (e && canReplay && said && Number.isFinite(saidMs)) {
      showEdge(said, saidMs);
    } else if (edgeTargetEl.current) {
      scheduleEdgeHide();
    }

    const el = live ? null : targetSpot?.el ?? null;
    if (el === prev) return;
    hover.current = el;
    railData.current.hover = el;
    rail.current?.drawMap();
    linkTranscript(el);
  }
  const goTo = useCallback((selector: string) => {
    following.current = false;
    setSettledIn(true);
    requestAnimationFrame(() => article.current?.querySelector(selector)?.scrollIntoView({ behavior: reduced() ? "instant" : "smooth" }));
  }, []);
  const dropTip = useCallback(() => (saved.set("rightClick", true), setTipSeen(true)), []);
  const markReplayed = useCallback(() => {
    saved.set("replayGuideDone", true);
    setGuideDone(true);
    if (!tipSeen) dropTip();
  }, [tipSeen, dropTip]);
  const dismissGuide = useCallback(() => {
    saved.set("replayGuideDone", true);
    setGuideDone(true);
    if (!tipSeen) dropTip();
    clearEdge();
  }, [tipSeen, dropTip, clearEdge]);
  const playParagraph = useCallback((ms: number) => {
    void play(ms).then((ok) => {
      if (ok) markReplayed();
    });
  }, [play, markReplayed]);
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
  useEffect(() => {
    const b = scriptBox.current;
    const el = b?.querySelectorAll<HTMLElement>("button")[at];
    if (b && el) b.scrollTop = el.offsetTop - b.clientHeight / 2;
  }, [at, script]);

  const failed = !recorder && status === "error";
  const alert: [string, string, string] | null =
    saving && trouble === "server" ? ["plain", "server-off", T.serverWait]
    : live && trouble ? ALERTS[trouble]
    : failed ? ["red", "circle-alert", d!.talk.errorMessage === "no-speech" ? T.noSpeech : T.failed] : null;
  // Watching the final note being made ends with a sign: it is ready. Not after stopping, and not on opening a page.
  const madeFrom = useRef<string | null>(null);
  const finalAt = d?.finalNote?.generatedAt ?? "";
  useEffect(() => {
    if (generating) {
      madeFrom.current ??= finalAt;
      setFinale("");
    } else if (status === "ready" && madeFrom.current !== null && !items.length) {
      if (finalAt !== madeFrom.current) setFinale("sign");
      madeFrom.current = null;
    }
  }, [generating, status, finalAt, items.length]);
  useEffect(() => {
    if (!finale) return;
    const t = setTimeout(() => setFinale(finale === "sign" ? "told" : ""), finale === "sign" ? 4200 : 5000);
    return () => clearTimeout(t);
  }, [finale]);
  const palette = note?.palette;
  const confetti = useMemo(() => (palette ? [palette.theme, palette.c1, palette.c2, palette.c3] : ["#008C9A", "#5FC2C9", "#A9DFE2"]), [palette]);
  const step = stepText(d?.talk.progress, doing);
  const share = stepShare(d?.talk.progress);
  const waiting = saving ? T.saving : working ? step ?? (status === "generating" ? `${T.writing}${pct ? ` ${pct}%` : ""}` : status === "transcribing" ? T.transcribing : T.listening) : "";

  if (!d && down) return <main id="home"><ServerDown /></main>;
  // Until the talk has loaded, the page is drawn empty around the thumbnail, which is already growing.
  const v = d ?? stub(id);
  const pic = origin(id)?.pic;
  return (
    <>
      <PageFade over="#note" />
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
                      {note?.blocks.some((b) => Array.isArray(b.plain) && b.plain.length > 0) &&
                        item(viewMode === "text" ? "layout-grid" : "file-text", viewMode === "text" ? T.seePictures : T.seeText, () => {
                          const was = modeAnchor.current;
                          if (was && Math.abs(scrollY - was.y) < 2) was.held = true;
                          else {
                            const first = [...(article.current?.querySelectorAll<HTMLElement>("[data-b]") ?? [])].find((b) => b.getBoundingClientRect().bottom > 80);
                            modeAnchor.current = first ? { bid: first.dataset.b!, top: first.getBoundingClientRect().top, y: scrollY, held: true } : null;
                          }
                          setViewMode((m) => (m === "text" ? "visual" : "text"));
                        })}
                      {!v.finalNote && v.liveNote && status === "ready" && item("sparkles", T.makeFinal, () => void api.rewrite(id, true))}
                      {v.finalNote && v.talk.hasPreviousNote && item("undo-2", T.previous, () => void api.previous(id))}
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
          {reading ? (
            <Transcript
              sentences={sentences}
              interim={interim}
              growing={status === "transcribing"}
              writing={penRanges}
              onPlay={playAt}
              innerRef={transcriptList}
            />
          ) : (
            <Outline note={note} section={section} growing={split} pen={pen?.id} onGo={goTo} innerRef={outline} />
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
          onMouseLeave={(e) => {
            if ((e.relatedTarget as Element | null)?.closest?.(".replay-edge")) return;
            point();
          }}
          onContextMenu={(e) => {
            if (live) return;
            const s = partOf(e);
            const said = (e.target as Element).closest<HTMLElement>("[data-ms]");
            if (!s && !said) return;
            e.preventDefault();
            playParagraph(s ? s.start : Number(said!.dataset.ms));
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
              <p>{agentText(doing) ?? (sentences.length ? T.needMore : T.listenHint)}{doing.agent && <Elapsed key={doing.agent} since={doing.since} />}</p>
            </motion.div>
          )}
          {!live && (working || saving) && !blocks && d && (saving ? <div className="listen"><p>{T.saving}</p></div> : <Waiting talk={d.talk} doing={doing} heard={sentences.length} />)}
          <AnimatePresence>
            {!d && pic && <motion.img key="fly" className="flyimg" src={pic} alt="" exit={{ opacity: 0, transition: { duration: 0.15, ease: "easeOut" } }} />}
          </AnimatePresence>
          {note ? (
            <Note note={note} stream={stream} mode={viewMode} limit={!settledIn && !active ? 5 : undefined} onUiRendered={uiRendered} />
          ) : !split && !live && sentences.length > 0 ? (
            <Script sentences={sentences} />
          ) : null}
          <OldNoteHint article={article} active={generating} />
          {/* While words are still coming in, three dots under the last block say the note is still growing. */}
          <AnimatePresence>
            {(live || (!recorder && status === "transcribing")) && blocks > 0 && !pen && (
              <motion.div key="more" className="more-coming" role="status" aria-label={T.moreComing} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={spring(POP)}>
                <i /><i /><i />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        <aside className="rail">
          <div className="rail-head" aria-hidden="true">
            <span>{T.railNote}</span>
            <span>{T.railTalk}</span>
          </div>
          <div id="stage" ref={stage}>
            <div className="minibox">
              <canvas ref={mini} data-glass-clean="" role="img" aria-label={T.thumb} />
            </div>
            <svg ref={map} aria-label={T.map} />
            <div ref={miniLens} className="mini-lens" />
            <div ref={railHandle} className="rail-handle hit grab" data-bar="" data-handle="">
              <span className="rail-grip-lines" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            </div>
            <div ref={grip} className="grip" />
          </div>
          {(() => {
            const durMs = Math.max(v.talk.durationMs || 0, v.sentences.at(-1)?.endMs || 0);
            const present = note
              ? (["main", "again", "caveat", "example"] as const).filter((k) =>
                  note.blocks.some((b) => b.sources.some((s) => s.kind === k)),
                )
              : [];
            if (!present.length && !durMs) return null;
            const colorOf = { main: note?.palette?.theme || "var(--main)", again: "var(--again)", caveat: "var(--caveat)", example: "var(--example)" };
            return (
              <div className="rail-foot" aria-hidden="true">
                {durMs > 0 && <span className="rail-span">00:00 – {fmt(durMs)}</span>}
                {present.length > 0 && (
                  <div className="rail-legend">
                    {present.map((k) => (
                      <span key={k}>
                        <i style={{ background: colorOf[k] }} />
                        {T.kinds[k]}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
          {!recorder && v.talk.status !== "recording" && (
            <div className="vidslot">
              <AnimatePresence initial={false}>
                {v.talk.hasVideo && !picture && !watching && (
                  <motion.div
                    key="vid-open"
                    className="vid-open-wrap"
                    initial={{ opacity: 0, height: 0, scale: 0.94 }}
                    animate={{ opacity: 1, height: 38, scale: 1 }}
                    exit={{ opacity: 0, height: 0, scale: 0.92, transition: { duration: 0.2, ease: "easeOut" } }}
                    transition={spring("layout")}
                  >
                    <button className="pill vid-open" data-glass-host="" onClick={() => setPicture(true)}>
                      <Glass />
                      <Icon n="video" />
                      {T.showVideo}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
              <TalkVideo
                ref={video}
                src={`/api/talks/${id}/media`}
                shown={picture && v.talk.hasVideo}
                onHide={() => setPicture(false)}
                full={full}
                setFull={setFull}
                onWatching={setWatching}
                playing={playing}
                setPlaying={setPlaying}
                toggle={toggle}
                now={now}
                duration={v.talk.durationMs}
                seek={seek}
              />
            </div>
          )}
        </aside>
      </div>

      <div id="bar" ref={bar}>
        {/* The transcript and the microphone list rise from behind the bar, full width, and grow taller. */}
        <AnimatePresence>
          {script && (
            <Morph id="script" key="script" glass={card} innerRef={scriptBox} from="under">
              <ScriptButtons sentences={sentences} at={at} onPlay={playAt} />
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
        <AnimatePresence>{finale === "sign" && <Finale key="finale" colors={confetti} />}</AnimatePresence>
        <div className={`in ${alert?.[0] ?? ""}`} data-glass-host="">
          {/* An alert colours the bar: tinted glass in that colour instead of the dark clear glass. Over the large
              video it is plain dark: the glass is drawn from the page, and would show the note behind the video. */}
          {alert ? <GlassLayer key="alert" material="tinted" swell={false} pull={false} /> : !watching && <GlassLayer key="dark" {...dark} swell={false} pull={false} except=".old" />}
          {/* A glass button takes its colour when it is made, so it is made anew when the bar changes colour. */}
          {saving ? (
            <span className="round big"><Icon n="loader-circle" /></span>
          ) : live ? (
            <button key={`stop-${alert?.[0]}`} className="round big stop" data-glass-host="" aria-label={T.stop} title={T.stop} onClick={finish}><Glass /><Icon n="square" /></button>
          ) : (
            <button key={`play-${alert?.[0]}`} className="round big" data-glass-host="" aria-label={playing ? T.pause : T.play} title={playing ? T.pause : T.play} onClick={toggle}>
              <Glass />
              <Icon n={playing ? "pause" : "play"} />
            </button>
          )}
          <span className="time">{fmt(now)}</span>
          {live && trouble !== "silent" && <Waves source={recorder.wave} bands={7} bar={3} gap={3} color={alert?.[0] === "plain" ? "#14212B" : "#fff"} cls="wave" />}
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
          ) : finale ? (
            <button className="cap ready" onClick={() => (setFinale(""), scrollTo({ top: 0, behavior: reduced() ? "instant" : "smooth" }))}>
              <Icon n="check" />
              {T.finalDone}
            </button>
          ) : (
            <button className="cap" title={caption || T.transcript} aria-expanded={script} onClick={() => setScript(!script)}>{caption}</button>
          )}
          <div className="tools">
            {!recorder && status === "ready" && !alert && (
              <Popover text={`${speed}×`} label={T.speed} btn="pill speed" cls="menu speeds" from="bottom">
                {(close) =>
                  SPEEDS.map((x) => (
                    <button key={x} className={x === speed ? "on" : ""} aria-pressed={x === speed} onClick={() => (close(), setSpeed(x), saved.set("speed", x))}>
                      {x}×
                    </button>
                  ))
                }
              </Popover>
            )}
            {generating && blocks > 0 && (v.finalNote || v.liveNote) && (
              <button className="round" data-glass-host="" aria-label={T.stopWriting} title={T.stopWritingWhat} onClick={() => api.stopRewrite(id).catch(() => {})}>
                <Glass />
                <Icon n="square" />
              </button>
            )}
            {!saving && !alert && (
              <button
                className="pill askb"
                data-glass-host=""
                aria-pressed={asking}
                onClick={() => (asking ? (setPicking(false), setAsk(false)) : full ? (setFull(false), setTimeout(() => setAsk(true), reduced() ? 0 : 360)) : setAsk(true))}
              >
                <Glass />
                <Icon n={asking ? "x" : "message-circle"} />
                {asking ? T.close : T.ask}
              </button>
            )}
          </div>
        </div>
      </div>

      <AnimatePresence>
        {generating && blocks > 0 && awayFromTop ? (
          <motion.button
            key="to-top"
            className="pill new-cards"
            data-glass-host=""
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={spring(POP)}
            onClick={() => {
              following.current = !penEl();
              setNewCards(0);
              scrollTo({ top: 0, behavior: reduced() ? "instant" : "smooth" });
            }}
          >
            <Glass />
            <Icon n="arrow-up" />
            {T.backToTop}
          </motion.button>
        ) : (
          newCards > 0 && (
            <motion.button
              key="new-cards"
              className="pill new-cards"
              data-glass-host=""
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              transition={spring(POP)}
              onClick={() => {
                following.current = true;
                setNewCards(0);
              }}
            >
              <Glass />
              {T.newCards(newCards)}
              <Icon n="arrow-down" />
            </motion.button>
          )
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
      {/* The label on the talk bar comes out beside the bar and fades a moment after the pointer leaves. */}
      <AnimatePresence>
        {tip && (
          <motion.div
            key="tip"
            className="tipbox beside"
            style={{ right: document.documentElement.clientWidth - tip.right, top: tip.y }}
            initial={{ opacity: 0, x: 8, clipPath: "inset(0 0 0 60% round 15px)" }}
            animate={{ opacity: 1, x: 0, clipPath: "inset(0 0 0 0% round 0px)", transition: spring(POP) }}
            exit={{ opacity: 0, x: 4, transition: spring(POP_BACK) }}
          >
            <div className="mousetip">
              {tip.color ? <i style={{ background: tip.color }} /> : tip.text.match(/^\d+:\d+$/) && <Icon n="play" />}
              {tip.text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {edge && !tip && (() => {
          const ctrlW = guideDone ? 30 : lang === "en" ? 142 : 110;
          const maxRight = asking
            ? (document.getElementById("ask")?.getBoundingClientRect().left ?? innerWidth) - 10
            : innerWidth - 10;
          const left = Math.min(edge.anchorRight + 6, Math.max(12, maxRight - ctrlW));
          const label = T.replayBtnLabel(fmt(edge.start));
          const isLit = playing && lit.current === edge.el;
          return (
            <motion.div
              key="replay-edge"
              className="replay-edge"
              style={{ left, top: edge.top }}
              initial={{ opacity: 0, x: -6, scale: 0.96 }}
              animate={{ opacity: 1, x: 0, scale: 1, transition: spring("microInteraction") }}
              exit={{ opacity: 0, x: -4, scale: 0.96, transition: spring(POP_BACK) }}
              onMouseEnter={() => {
                edgePinned.current = true;
                if (edgeHideTimer.current) {
                  clearTimeout(edgeHideTimer.current);
                  edgeHideTimer.current = 0;
                }
              }}
              onMouseLeave={() => {
                edgePinned.current = false;
                scheduleEdgeHide();
              }}
            >
              <AnimatePresence mode="popLayout" initial={false}>
                {!guideDone ? (
                  <motion.div
                    key="guide"
                    className="replay-guide"
                    initial={{ opacity: 0, scale: 0.96 }}
                    animate={{ opacity: 1, scale: 1, transition: spring("microInteraction") }}
                    exit={{ opacity: 0, scale: 0.94, transition: spring(POP_BACK) }}
                  >
                    <button
                      type="button"
                      className="replay-guide-play"
                      aria-label={label}
                      onClick={(e) => {
                        e.stopPropagation();
                        playParagraph(edge.start);
                      }}
                    >
                      <span className="replay-guide-badge" aria-hidden="true">
                        <Icon n="play" />
                      </span>
                      <span className="replay-guide-copy">
                        <span className="replay-title">{T.replayPlay}</span>
                        <span className="replay-sub">{T.replayRightClick}</span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="replay-guide-close"
                      aria-label={T.replayDismiss}
                      title={T.replayDismiss}
                      onClick={(e) => {
                        e.stopPropagation();
                        dismissGuide();
                      }}
                    >
                      <Icon n="x" />
                    </button>
                  </motion.div>
                ) : (
                  <motion.button
                    key="compact"
                    type="button"
                    className={`replay-btn${isLit ? " on" : ""}`}
                    aria-label={label}
                    title={label}
                    initial={{ opacity: 0, scale: 0.88 }}
                    animate={{ opacity: 1, scale: 1, transition: spring("microInteraction") }}
                    exit={{ opacity: 0, scale: 0.88, transition: spring(POP_BACK) }}
                    onClick={(e) => {
                      e.stopPropagation();
                      playParagraph(edge.start);
                    }}
                  >
                    <Icon n="play" />
                  </motion.button>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })()}
      </AnimatePresence>
    </>
  );
}
