import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, ApiError, isKeyRequired, noServer } from "../api";
import { ensureAiReady, openAuthModal, refreshAuth } from "../lib/auth";
import { type Mode, RecError, Recorder } from "../lib/recorder";
import { POP, reduced, spring } from "../lib/motion";
import { listScroll, origin, preload, remember } from "../lib/zoom";
import { stepShare, stepText } from "../lib/progress";
import { saved, T } from "../lib/text";
import type { TalkMeta } from "../types";
import { AuthButton } from "../ui/CloudAuth";
import { dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { type MenuItem, openMenu } from "../ui/Menu";
import { PageFade } from "../ui/Fade";
import { Glass } from "../ui/Glass";
import { Popover } from "../ui/Popover";
import { ServerDown } from "../ui/ServerDown";
import { Settings } from "../ui/Settings";

const MODES = [
  ["mic", "mic"],
  ["sys", "volume-2"],
  ["scr", "monitor"],
] as const;

function ModePanel({ mode, setMode }: { mode: Mode; setMode: (m: Mode) => void }) {
  const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
  useEffect(() => {
    const load = () => navigator.mediaDevices.enumerateDevices().then((d) => setMics(d.filter((x) => x.kind === "audioinput" && x.label && x.deviceId !== "default")));
    load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () => navigator.mediaDevices.removeEventListener("devicechange", load);
  }, []);
  const toggle = (k: "mic" | "sys" | "scr") => {
    const next = { ...mode, [k]: !mode[k] };
    if (next.mic || next.sys) setMode(next);
  };
  return (
    <>
      <h2>{T.recSettings}</h2>
      <p>{T.recSettingsText}</p>
      <div className="tiles">
        {MODES.map(([k, icon]) => (
          <button key={k} className={`tile ${mode[k] ? "on" : ""}`} data-glass-host="" aria-pressed={mode[k]} onClick={() => toggle(k)}>
            <Glass />
            <Icon n={icon} />
            {T[k]}
          </button>
        ))}
      </div>
      {mode.mic && mics.length > 1 && (
        <div className="select-wrap">
          <select aria-label={T.whichMic} value={mode.deviceId ?? ""} onChange={(e) => setMode({ ...mode, deviceId: e.target.value || undefined })}>
            {!mics.some((m) => m.deviceId === mode.deviceId) && <option value="">{T.mic}</option>}
            {mics.map((m) => (
              <option key={m.deviceId} value={m.deviceId}>{m.label.replace(/ \([0-9a-f:]+\)$/i, "")}</option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

const dayOf = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86_400_000);
  return days <= 0 ? T.today : days === 1 ? T.yesterday : T.earlier;
};
const length = (ms: number) => (ms < 60_000 ? T.seconds(Math.round(ms / 1000)) : T.minutes(Math.round(ms / 60_000)));

/** The list as last seen, so it is there at once when someone comes back from a note. */
let lastList: TalkMeta[] | null = null;

export type HomeState = "active" | "ghost" | "back" | "hidden";

/**
 * `ghost`: a talk is opening — the list stays pinned behind it and fades out.
 * `hidden`: a talk is open — the list stays mounted (so returning never reloads it) with display: none.
 * `back`: a talk is closing — the list is pinned behind it, fading in while the note shrinks into its thumbnail.
 * `active`: the list is on screen in normal flow.
 */
export function Home({ onOpen, onRecording, state = "active", talkId = null, sessionKey = 0 }: { onOpen: (id: string) => void; onRecording: (r: Recorder) => void; state?: HomeState; talkId?: string | null; sessionKey?: number }) {
  const [talks, setTalksState] = useState<TalkMeta[] | null>(lastList);
  const setTalks: typeof setTalksState = (v) => setTalksState((old) => (lastList = typeof v === "function" ? v(old) : v));
  const [mode, setModeState] = useState<Mode>(() => saved.get("mode", { mic: true, sys: false, scr: false }));
  const [busy, setBusy] = useState<"" | "rec" | "import">("");
  const [down, setDown] = useState(false);
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const setMode = (m: Mode) => {
    saved.set("mode", m);
    setModeState(m);
  };

  // Opening a talk: its thumbnail starts growing into the note at once (see lib/zoom), the talk loads on
  // the way, and the list stays behind it for a moment, fading out. Coming back, the list is where it was.
  const page = useRef<HTMLElement>(null);
  function go(id: string, row?: Element | null) {
    if (state === "ghost" || state === "hidden") return;
    const thumb = row?.querySelector<HTMLElement>(".thumb") ?? null;
    remember(id, thumb, state === "active" ? scrollY : listScroll());
    preload(id, 5_000);
    onOpen(id);
  }
  const bgAnim = useRef<Animation | null>(null);
  const prevState = useRef<HomeState>(state);
  const lastTalkId = useRef<string | null>(talkId);
  if (talkId) lastTalkId.current = talkId;
  const [layoutOn, setLayoutOn] = useState(state === "active");

  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const prev = prevState.current;
    prevState.current = state;
    el.inert = state === "ghost" || state === "hidden";

    const resetThumbs = () => el.querySelectorAll<HTMLElement>(".thumb").forEach((x) => x.style.removeProperty("visibility"));
    const hideThumb = (id: string | null) => {
      resetThumbs();
      if (id) el.querySelectorAll<HTMLElement>(`[data-talk="${id}"] .thumb`).forEach((x) => (x.style.visibility = "hidden"));
    };
    // While a note page is transitioning over the list, pin the list at its exact scroll offset and full width.
    const pin = (interactive: boolean) => {
      Object.assign(el.style, {
        position: "fixed",
        left: "0",
        right: "0",
        width: "100%",
        top: `${-listScroll()}px`,
        zIndex: "-1",
        pointerEvents: interactive ? "auto" : "none",
        willChange: "transform, filter, opacity",
        contain: "layout style",
      });
      el.style.removeProperty("display");
    };
    const setCameraOrigin = (id: string | null) => {
      const o = id ? origin(id) : null;
      if (!o) {
        el.style.transformOrigin = `50% ${Math.round(listScroll() + innerHeight / 2)}px`;
        return;
      }
      const r = el.getBoundingClientRect();
      const ox = o.rect.left + o.rect.width / 2 - r.left;
      const oy = o.rect.top + o.rect.height / 2 - r.top;
      el.style.transformOrigin = `${ox.toFixed(1)}px ${oy.toFixed(1)}px`;
    };
    const stopBg = () => {
      bgAnim.current?.cancel();
      bgAnim.current = null;
    };
    const unpin = () => {
      stopBg();
      ["position", "left", "right", "width", "top", "z-index", "pointer-events", "display", "opacity", "filter", "transform", "transform-origin", "will-change", "contain"].forEach((k) =>
        el.style.removeProperty(k),
      );
      resetThumbs();
    };

    if (state === "ghost") {
      setLayoutOn(false);
      // If opening a new talk while Home is still settling (from back or active follow-through), pick up smoothly.
      const moving = bgAnim.current && bgAnim.current.playState !== "finished" && bgAnim.current.playState !== "idle";
      const cs = moving ? getComputedStyle(el) : null;
      const fromTransform = cs && cs.transform !== "none" ? cs.transform : "scale(1)";
      const fromFilter = cs && cs.filter !== "none" ? cs.filter : "blur(0px) brightness(1) saturate(1)";
      const fromOpacity = cs && Number.isFinite(Number(cs.opacity)) ? Number(cs.opacity) : 1;
      stopBg();
      pin(false);
      setCameraOrigin(talkId);
      hideThumb(talkId);
      bgAnim.current = reduced()
        ? el.animate([{ opacity: fromOpacity }, { opacity: 0 }], { duration: 150, easing: "linear", fill: "forwards" })
        : el.animate(
            [
              { transform: fromTransform, filter: fromFilter, opacity: fromOpacity, offset: 0 },
              { transform: "scale(1.07)", filter: "blur(7px) brightness(1.06) saturate(0.72)", opacity: Math.min(fromOpacity, 0.58), offset: 0.48 },
              { transform: "scale(1.12)", filter: "blur(12px) brightness(1.14) saturate(0.45)", opacity: 0, offset: 1 },
            ],
            { duration: 740, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
          );
      return;
    }
    if (state === "hidden") {
      setLayoutOn(false);
      stopBg();
      el.style.display = "none";
      return;
    }
    if (state === "back") {
      setLayoutOn(false);
      // Capture current visual transform/filter/opacity before cancelling so interrupting mid-open
      // transitions forward smoothly from the exact current state.
      const interrupted = prev === "ghost";
      const cs = interrupted ? getComputedStyle(el) : null;
      const fromTransform = cs && cs.transform !== "none" ? cs.transform : "scale(1.12)";
      const fromFilter = cs && cs.filter !== "none" ? cs.filter : "blur(12px) brightness(1.14) saturate(0.45)";
      const fromOpacity = cs && Number.isFinite(Number(cs.opacity)) ? Number(cs.opacity) : 0;
      stopBg();
      pin(true);
      if (!interrupted) setCameraOrigin(talkId);
      hideThumb(talkId);
      bgAnim.current = reduced()
        ? el.animate([{ opacity: fromOpacity }, { opacity: 1 }], { duration: 150, easing: "linear", fill: "forwards" })
        : interrupted
          ? el.animate(
              [
                { transform: fromTransform, filter: fromFilter, opacity: fromOpacity, offset: 0 },
                { transform: "scale(1)", filter: "blur(0px) brightness(1) saturate(1)", opacity: 1, offset: 1 },
              ],
              { duration: 480, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
            )
          : el.animate(
              [
                { transform: "scale(1.12)", filter: "blur(12px) brightness(1.14) saturate(0.45)", opacity: 0, offset: 0 },
                { transform: "scale(1.06)", filter: "blur(6px) brightness(1.04) saturate(0.8)", opacity: 0.72, offset: 0.32 },
                { transform: "scale(1)", filter: "blur(0px) brightness(1) saturate(1)", opacity: 1, offset: 1 },
              ],
              { duration: 700, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
            );
      return;
    }
    // state === "active"
    // If Home was still finishing its slower scale/blur recovery when the note landed,
    // carry the remaining follow-through into normal flow so Home settles gracefully after the note arrives.
    const carry = prev === "back" && !reduced() && bgAnim.current && bgAnim.current.playState !== "finished" && bgAnim.current.playState !== "idle";
    const cs = carry ? getComputedStyle(el) : null;
    const tailTransform = cs && cs.transform !== "none" ? cs.transform : null;
    const tailFilter = cs && cs.filter !== "none" ? cs.filter : "blur(0px) brightness(1) saturate(1)";
    const tailOpacity = cs && Number.isFinite(Number(cs.opacity)) ? Number(cs.opacity) : 1;

    unpin();
    if (prev !== "active") {
      scrollTo({ top: listScroll(), behavior: "instant" });
      if (tailTransform) {
        setCameraOrigin(lastTalkId.current);
        el.style.willChange = "transform, filter, opacity";
        const anim = el.animate(
          [
            { transform: tailTransform, filter: tailFilter, opacity: tailOpacity, offset: 0 },
            { transform: "scale(1)", filter: "blur(0px) brightness(1) saturate(1)", opacity: 1, offset: 1 },
          ],
          { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
        bgAnim.current = anim;
        anim.onfinish = () => {
          if (bgAnim.current === anim) {
            bgAnim.current = null;
            el.style.removeProperty("transform-origin");
            el.style.removeProperty("will-change");
          }
        };
      } else if (prev === "hidden") {
        bgAnim.current = reduced()
          ? el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "linear" })
          : el.animate(
              [
                { filter: "blur(7px) brightness(1.06) saturate(0.75)", opacity: 0.35, offset: 0 },
                { filter: "blur(0px) brightness(1) saturate(1)", opacity: 1, offset: 1 },
              ],
              { duration: 280, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
            );
      }
    } else {
      const y = listScroll();
      if (y) scrollTo({ top: y, behavior: "instant" });
    }
  }, [state, talkId, sessionKey]);

  // Re-enable Motion layout animations only after unpinning and scroll restoration have painted,
  // so rows never fly across the screen from the talk page's scroll offset.
  useEffect(() => {
    if (state !== "active") {
      setLayoutOn(false);
      return;
    }
    const raf = requestAnimationFrame(() => setLayoutOn(true));
    return () => cancelAnimationFrame(raf);
  }, [state]);

  // Warm up the talks on the list while nothing else is going on, so opening one is instant.
  useEffect(() => {
    if (state !== "active" || !talks) return;
    const ready = talks.filter((t) => t.status === "ready").slice(0, 8);
    let i = 0;
    let stop = false;
    const next = (): void => void (!stop && i < ready.length && preload(ready[i++].id, 60_000).then(next));
    const t = setTimeout(next, 600);
    return () => ((stop = true), clearTimeout(t));
  }, [!talks, state]);

  const lastTalksSig = useRef("");
  const load = () =>
    api
      .talks()
      .then((t) => {
        const sig = JSON.stringify(t);
        if (sig !== lastTalksSig.current) {
          lastTalksSig.current = sig;
          setTalks(t);
        }
        setDown(false);
      })
      .catch((e) => setDown(noServer(e)));
  useEffect(() => {
    if (state === "active") {
      // Wait past the 260ms return follow-through animation before refreshing so React doesn't repaint mid-blur.
      const first = setTimeout(load, talks ? 320 : 0);
      const t = setInterval(load, 3000);
      return () => (clearTimeout(first), clearInterval(t));
    }
    if (!talks) load();
  }, [state]);

  async function start(m = mode) {
    if (busy) return;
    setBusy("rec");
    try {
      onRecording(await Recorder.start(m));
    } catch (e) {
      const again = { label: T.tryAgain, run: () => start(m) };
      const close = { label: T.cancel };
      const code = (e as RecError).code;
      if (code === "auth") {
        void refreshAuth();
        openAuthModal({ onReady: () => void start(m) });
      }
      else if (code === "nomic") dialog({ icon: "mic-off", title: T.noMic, text: T.noMicText, actions: [{ label: T.recSys, run: () => { const n = { ...m, mic: false, sys: true }; setMode(n); start(n); } }, again] });
      else if (code === "denied") dialog({ icon: "mic-off", title: T.denied, text: T.deniedText, actions: [close, again] });
      else if (code === "busy") dialog({ icon: "mic-off", title: T.micBusy, text: T.micBusyText, actions: [close, again] });
      else if (code === "nosound") dialog({ icon: "volume-x", title: T.noSound, text: T.noSoundText, actions: [close, again] });
      else if (code === "noserver") dialog({ icon: "server-off", title: T.noServer, text: T.noServerText, actions: [close, again] });
    } finally {
      setBusy("");
    }
  }

  function record() {
    void ensureAiReady(() => {
      if (saved.get("consent", false)) return void start();
      dialog({
        icon: "mic", calm: true, title: T.consentTitle, text: T.consentText,
        actions: [{ label: T.cancel }, { label: T.consentOk, run: () => { saved.set("consent", true); start(); } }],
      });
    });
  }

  async function importFile(f: File) {
    setBusy("import");
    try {
      onOpen((await api.import(f)).id);
    } catch (e) {
      if (isKeyRequired(e)) {
        void refreshAuth();
        openAuthModal({ onReady: () => void importFile(f) });
      } else if (e instanceof ApiError && e.code === "PAYLOAD_TOO_LARGE") {
        dialog({ icon: "circle-alert", title: T.importFailed, text: T.importTooLarge, actions: [{ label: T.gotIt }] });
      } else if (e instanceof ApiError && e.code === "SERVER_BUSY") {
        dialog({ icon: "clock", title: T.importFailed, text: T.serverBusy, actions: [{ label: T.cancel }, { label: T.tryAgain, run: () => importFile(f) }] });
      } else {
        dialog({ icon: "server-off", title: T.noServer, text: T.noServerText, actions: [{ label: T.cancel }, { label: T.tryAgain, run: () => importFile(f) }] });
      }
    } finally {
      setBusy("");
    }
  }

  // ---------- the list ----------
  const count = new Map<string, number>();
  talks?.forEach((t) => t.tags?.forEach((x) => count.set(x, (count.get(x) ?? 0) + 1)));
  const tags = [...count].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([x]) => x);
  const q = query.trim().toLowerCase();
  const shown = (talks ?? []).filter(
    (t) => (!tag || t.tags?.includes(tag)) && (!q || t.title.toLowerCase().includes(q) || t.tags?.some((x) => x.toLowerCase().includes(q)))
  );
  const groups: [string, TalkMeta[]][] = [];
  for (const t of shown) {
    const day = dayOf(t.createdAt);
    const g = groups.find(([d]) => d === day);
    if (g) g[1].push(t);
    else groups.push([day, [t]]);
  }

  const busyTalk = (t: TalkMeta) => ["recording", "transcribing", "generating"].includes(t.status);
  const isReadonly = (t: TalkMeta) => Boolean(t.readonly || t.isSample);
  function items(t: TalkMeta): MenuItem[] {
    const list: MenuItem[] = [
      { icon: "arrow-up-right", label: T.open, run: () => go(t.id, document.querySelector(`[data-talk="${t.id}"]`)) },
    ];
    if (isReadonly(t)) return list;
    list.push({ icon: "pencil-line", label: T.rename, run: () => setRenaming(t.id) });
    if (!busyTalk(t) && t.hasFinalNote && !t.hasFrozenNote)
      list.push({
        icon: "refresh-cw", label: T.again,
        run: () => dialog({ icon: "refresh-cw", calm: true, title: T.againAsk, text: T.againWhat, actions: [{ label: T.cancel }, { label: T.again, run: () => void ensureAiReady(() => void api.rewrite(t.id, true).then(load).catch((e) => isKeyRequired(e) && openAuthModal())) }] }),
      });
    if (!busyTalk(t) || t.status === "error")
      list.push({
        icon: "trash-2", label: T.del, danger: true,
        run: () => dialog({ icon: "trash-2", danger: true, title: T.delAsk, text: T.delWhat, actions: [{ label: T.cancel }, { label: T.del, run: () => api.remove(t.id).then(load) }] }),
      });
    return list;
  }
  function rename(t: TalkMeta, title: string) {
    setRenaming(null);
    const v = title.trim();
    if (!v || v === t.title) return;
    setTalks((all) => all && all.map((x) => (x.id === t.id ? { ...x, title: v } : x)));
    api.rename(t.id, v).catch(load);
  }

  const itemLayout = state === "active" && layoutOn ? ("position" as const) : false;

  function row(t: TalkMeta) {
    const working = busyTalk(t);
    const old = saved.get<string | null>(`thumb.${t.id}`, null);
    const pic = t.thumbAt ? `/api/talks/${t.id}/thumb?v=${Math.round(t.thumbAt)}` : old;
    const step = working ? stepText(t.progress) : null;
    const share = working ? stepShare(t.progress) : null;
    return (
      <motion.div
        key={t.id}
        layout={itemLayout}
        className="talk"
        role="button"
        tabIndex={0}
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, height: 0, paddingTop: 0, paddingBottom: 0 }}
        transition={spring(POP)}
        data-talk={t.id}
        onPointerEnter={() => t.status === "ready" && preload(t.id, 15_000)}
        onClick={(e) => renaming !== t.id && go(t.id, e.currentTarget)}
        onKeyDown={(e) => e.key === "Enter" && renaming !== t.id && e.target === e.currentTarget && go(t.id, e.currentTarget)}
        onContextMenu={(e) => (e.preventDefault(), openMenu(e.clientX, e.clientY, items(t)))}
      >
        <span className="thumb">
          {pic && !working && <img src={pic} alt="" />}
          {working ? <Icon n="loader-circle" /> : t.status === "error" ? <Icon n="circle-alert" /> : !pic && <Icon n="audio-lines" />}
        </span>
        <span className="what">
          {renaming === t.id ? (
            <span className="rename-wrap" onClick={(e) => e.stopPropagation()}>
              <input
                className="rename"
                autoFocus
                defaultValue={t.title}
                aria-label={T.rename}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") rename(t, e.currentTarget.value);
                  if (e.key === "Escape") setRenaming(null);
                }}
                onBlur={(e) => rename(t, e.currentTarget.value)}
              />
            </span>
          ) : (
            <b>{t.title}</b>
          )}
          {step ? (
            <span className="step">
              {step}
              {share !== null && (
                <span className="meter">
                  <motion.i initial={false} animate={{ scaleX: Math.max(0.03, share) }} transition={spring("layout")} />
                </span>
              )}
            </span>
          ) : (
            (isReadonly(t) || !!t.tags?.length) && (
              <span className="tagline">
                {isReadonly(t) && <span className="chip small sample-badge">{T.sampleBadge}</span>}
                {t.tags?.map((x) => (
                  <span key={x} className="chip small">{x}</span>
                ))}
              </span>
            )
          )}
        </span>
        <span className="end">
          {t.status === "error" && <span className="why">{t.errorMessage === "no-speech" ? T.noSpeech : T.failed}</span>}
          {t.durationMs > 0 && length(t.durationMs)}
          <button
            className="round more"
            aria-label={T.more}
            title={T.more}
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              openMenu(r.right, r.bottom + 6, items(t), true);
            }}
          >
            <Icon n="ellipsis" />
          </button>
        </span>
      </motion.div>
    );
  }

  return (
    <main id="home" ref={page}>
      {state === "active" && <PageFade over="#home" only="low" />}
      <div className="homebar">
        <header className="top">
          <h1>{T.talks}</h1>
          <button className="pill" data-glass-host="" title={T.importWhat} disabled={!!busy} onClick={() => void ensureAiReady(() => file.current!.click())}>
            <Glass mirror={0} except=".rec, .recset" />
            <Icon n={busy === "import" ? "loader-circle" : "file-play"} />
            {T.import}
          </button>
          <input ref={file} type="file" accept="audio/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importFile(f); }} />
          <div className="recset">
            <button className="pill rec" data-glass-host="" disabled={!!busy} onClick={record}>
              <Glass />
              {/* An input added or dropped slides its icon in or out, so the button grows and shrinks smoothly and its glass keeps up. */}
              <span className="modes">
                <AnimatePresence initial={false}>
                  {MODES.filter(([k]) => mode[k]).map(([k, icon]) => (
                    <motion.span
                      key={k}
                      initial={{ width: 0, opacity: 0, scale: 0.6 }}
                      animate={{ width: "auto", opacity: 1, scale: 1 }}
                      exit={{ width: 0, opacity: 0, scale: 0.6 }}
                      transition={reduced() ? { duration: 0 } : spring("layout")}
                    >
                      <Icon n={icon} />
                    </motion.span>
                  ))}
                </AnimatePresence>
              </span>
              {T.record}
            </button>
            <Popover icon="pencil" label={T.recSettings} cls="pop">
              {() => <ModePanel mode={mode} setMode={setMode} />}
            </Popover>
          </div>
          <AuthButton />
          <Settings />
        </header>
        {!down && !!talks?.length && (
          <div className="find">
            <label className="search">
              <Icon n="search" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={T.search} aria-label={T.search} />
            </label>
            {tags.length > 0 && (
              <div className="tags" role="group">
                {[null, ...tags].map((x) => (
                  <button key={x ?? ""} className={`chip ${tag === x ? "on" : ""}`} aria-pressed={tag === x} onClick={() => setTag(x)}>
                    {x ?? T.allTags}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      {down && <ServerDown />}
      {!down && talks?.length === 0 && (
        <motion.div className="empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring("layout")}>
          <h2>{T.emptyTitle}</h2>
          <p><Icon n="mic" />{T.emptyRec}</p>
          <p><Icon n="file-play" />{T.emptyImport}</p>
        </motion.div>
      )}
      {!down && talks && shown.length === 0 && talks.length > 0 && <p className="none">{T.noMatch}</p>}
      <AnimatePresence initial={false}>
        {!down &&
          groups.flatMap(([day, list]) => [
            <motion.h2 key={`day-${day}`} className="day" layout={itemLayout} transition={spring("layout")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {day}
            </motion.h2>,
            ...list.map((t) => row(t)),
          ])}
      </AnimatePresence>
    </main>
  );
}
