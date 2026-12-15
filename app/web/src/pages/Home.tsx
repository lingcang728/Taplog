import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, noServer } from "../api";
import { type Mode, RecError, Recorder } from "../lib/recorder";
import { animate } from "motion";
import { POP, spring } from "../lib/motion";
import { listScroll, preload, remember } from "../lib/zoom";
import { stepShare, stepText } from "../lib/progress";
import { saved, T } from "../lib/text";
import type { TalkMeta } from "../types";
import { dialog } from "../ui/Dialog";
import { Icon } from "../ui/Icon";
import { type MenuItem, openMenu } from "../ui/Menu";
import { PageFade } from "../ui/Fade";
import { Popover } from "../ui/Popover";
import { ServerDown } from "../ui/ServerDown";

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
          <button key={k} className={`tile ${mode[k] ? "on" : ""}`} aria-pressed={mode[k]} onClick={() => toggle(k)}>
            <Icon n={icon} />
            {T[k]}
          </button>
        ))}
      </div>
      {mode.mic && mics.length > 1 && (
        <select aria-label={T.whichMic} value={mode.deviceId ?? ""} onChange={(e) => setMode({ ...mode, deviceId: e.target.value || undefined })}>
          {!mics.some((m) => m.deviceId === mode.deviceId) && <option value="">{T.mic}</option>}
          {mics.map((m) => (
            <option key={m.deviceId} value={m.deviceId}>{m.label.replace(/ \([0-9a-f:]+\)$/i, "")}</option>
          ))}
        </select>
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

/**
 * `ghost` is the talk being opened: the list then only fades out behind it.
 * `back` is the talk being closed: the list is already there under it, fading in, while the note shrinks
 * back into its thumbnail; the thumbnail shows once the note has arrived.
 */
export function Home({ onOpen, onRecording, ghost, back }: { onOpen: (id: string) => void; onRecording: (r: Recorder) => void; ghost?: string | null; back?: string | null }) {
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
    const thumb = row?.querySelector<HTMLElement>(".thumb") ?? null;
    remember(id, thumb);
    preload(id, 5_000);
    onOpen(id);
  }
  const pinned = useRef(false);
  useLayoutEffect(() => {
    const el = page.current;
    if (!el) return;
    const thumbOf = (id: string) => el.querySelectorAll<HTMLElement>(`[data-talk="${id}"] .thumb`);
    // While a note page is on screen, the list sits behind it, pinned where it was on screen.
    const pin = () => {
      Object.assign(el.style, { position: "fixed", inset: "0", top: `${-listScroll()}px`, zIndex: "-1", pointerEvents: "none" });
      pinned.current = true;
    };
    if (ghost) {
      pin();
      thumbOf(ghost).forEach((x) => (x.style.visibility = "hidden"));
      animate(el, { opacity: 0 }, spring("contentReplacement"));
      return;
    }
    if (back) {
      pin();
      thumbOf(back).forEach((x) => (x.style.visibility = "hidden"));
      animate(el, { opacity: [0, 1] }, spring("contentReplacement", 0.05));
      return;
    }
    if (pinned.current) {
      ["position", "inset", "top", "z-index", "pointer-events"].forEach((k) => el.style.removeProperty(k));
      el.querySelectorAll<HTMLElement>(".thumb").forEach((x) => x.style.removeProperty("visibility"));
      pinned.current = false;
      scrollTo({ top: listScroll(), behavior: "instant" });
      return;
    }
    const y = listScroll();
    if (y) scrollTo({ top: y, behavior: "instant" });
    animate(el, { opacity: [0, 1] }, spring("contentReplacement"));
  }, [ghost, back]);

  // Warm up the talks on the list while nothing else is going on, so opening one is instant.
  useEffect(() => {
    if (ghost || back || !talks) return;
    const ready = talks.filter((t) => t.status === "ready").slice(0, 8);
    let i = 0;
    let stop = false;
    const next = (): void => void (!stop && i < ready.length && preload(ready[i++].id, 60_000).then(next));
    const t = setTimeout(next, 600);
    return () => ((stop = true), clearTimeout(t));
  }, [!talks, ghost, back]);

  const load = () => api.talks().then((t) => (setTalks(t), setDown(false))).catch((e) => setDown(noServer(e)));
  useEffect(() => {
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  async function start(m = mode) {
    if (busy) return;
    setBusy("rec");
    try {
      onRecording(await Recorder.start(m));
    } catch (e) {
      const again = { label: T.tryAgain, run: () => start(m) };
      const close = { label: T.cancel };
      const code = (e as RecError).code;
      if (code === "nomic") dialog({ icon: "mic-off", title: T.noMic, text: T.noMicText, actions: [{ label: T.recSys, run: () => { const n = { ...m, mic: false, sys: true }; setMode(n); start(n); } }, again] });
      else if (code === "denied") dialog({ icon: "mic-off", title: T.denied, text: T.deniedText, actions: [close, again] });
      else if (code === "busy") dialog({ icon: "mic-off", title: T.micBusy, text: T.micBusyText, actions: [close, again] });
      else if (code === "nosound") dialog({ icon: "volume-x", title: T.noSound, text: T.noSoundText, actions: [close, again] });
      else if (code === "noserver") dialog({ icon: "server-off", title: T.noServer, text: T.noServerText, actions: [close, again] });
    } finally {
      setBusy("");
    }
  }

  function record() {
    if (saved.get("consent", false)) return start();
    dialog({
      icon: "mic", calm: true, title: T.consentTitle, text: T.consentText,
      actions: [{ label: T.cancel }, { label: T.consentOk, run: () => { saved.set("consent", true); start(); } }],
    });
  }

  async function importFile(f: File) {
    setBusy("import");
    try {
      onOpen((await api.import(f)).id);
    } catch {
      dialog({ icon: "server-off", title: T.noServer, text: T.noServerText, actions: [{ label: T.cancel }, { label: T.tryAgain, run: () => importFile(f) }] });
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
  function items(t: TalkMeta): MenuItem[] {
    const list: MenuItem[] = [
      { icon: "arrow-up-right", label: T.open, run: () => go(t.id, document.querySelector(`[data-talk="${t.id}"]`)) },
      { icon: "pencil-line", label: T.rename, run: () => setRenaming(t.id) },
    ];
    if (!busyTalk(t) && t.hasFinalNote && !t.hasFrozenNote)
      list.push({
        icon: "refresh-cw", label: T.again,
        run: () => dialog({ icon: "refresh-cw", calm: true, title: T.againAsk, text: T.againWhat, actions: [{ label: T.cancel }, { label: T.again, run: () => api.rewrite(t.id, true).then(load) }] }),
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

  function row(t: TalkMeta) {
    const working = busyTalk(t);
    const old = saved.get<string | null>(`thumb.${t.id}`, null);
    const pic = t.thumbAt ? `/api/talks/${t.id}/thumb?v=${Math.round(t.thumbAt)}` : old;
    const step = working ? stepText(t.progress) : null;
    const share = working ? stepShare(t.progress) : null;
    return (
      <motion.div
        key={t.id}
        layout="position"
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
            <input
              className="rename"
              autoFocus
              defaultValue={t.title}
              aria-label={T.rename}
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.currentTarget.select()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") rename(t, e.currentTarget.value);
                if (e.key === "Escape") setRenaming(null);
              }}
              onBlur={(e) => rename(t, e.currentTarget.value)}
            />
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
            !!t.tags?.length && (
              <span className="tagline">
                {t.tags.map((x) => (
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
              openMenu(r.right - 184, r.bottom + 6, items(t));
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
      <PageFade />
      <header className="top">
        <h1>{T.talks}</h1>
        <button className="pill" title={T.importWhat} disabled={!!busy} onClick={() => file.current!.click()}>
          <Icon n={busy === "import" ? "loader-circle" : "folder-open"} />
          {T.import}
        </button>
        <input ref={file} type="file" accept="audio/*,video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importFile(f); }} />
        <div className="recset">
          <button className="pill rec" disabled={!!busy} onClick={record}>
            <span className="modes">{MODES.filter(([k]) => mode[k]).map(([k, icon]) => <Icon key={k} n={icon} />)}</span>
            {T.record}
          </button>
          <Popover icon="pencil" label={T.recSettings} cls="pop">
            {() => <ModePanel mode={mode} setMode={setMode} />}
          </Popover>
        </div>
      </header>
      {down && <ServerDown />}
      {!down && talks?.length === 0 && (
        <motion.div className="empty" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring("layout")}>
          <h2>{T.emptyTitle}</h2>
          <p><Icon n="mic" />{T.emptyRec}</p>
          <p><Icon n="folder-open" />{T.emptyImport}</p>
        </motion.div>
      )}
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
      {!down && talks && shown.length === 0 && talks.length > 0 && <p className="none">{T.noMatch}</p>}
      <AnimatePresence initial={false}>
        {!down &&
          groups.flatMap(([day, list]) => [
            <motion.h2 key={`day-${day}`} className="day" layout="position" transition={spring("layout")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              {day}
            </motion.h2>,
            ...list.map((t) => row(t)),
          ])}
      </AnimatePresence>
    </main>
  );
}
