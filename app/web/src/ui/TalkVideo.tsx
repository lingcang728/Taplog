import { AnimatePresence, animate, motion, motionValue } from "motion/react";
import { type Ref, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { PANE_CLOSE, PANE_OPEN, spring } from "../lib/motion";
import { fmt, T } from "../lib/text";
import { cssNumber } from "../lib/tokens";
import { Glass } from "./Glass";
import { Icon } from "./Icon";

/** How long the controls stay after the last movement while the video plays. */
const IDLE_MS = 2500;

interface Props {
  ref: Ref<HTMLVideoElement>;
  src: string;
  shown: boolean;
  onHide: () => void;
  full: boolean;
  setFull: (on: boolean) => void;
  onWatching?: (on: boolean) => void;
  playing: boolean;
  setPlaying: (on: boolean) => void;
  toggle: () => void;
  now: number;
  duration: number;
  seek: (ms: number) => void;
}

/**
 * The talk's video at the foot of the overview. It can fill the window: the same element grows out of its place
 * in the column and shrinks back into it, so it keeps playing. The bottom bar stays on top of it.
 */
export function TalkVideo({ ref, src, shown, onHide, full, setFull, onWatching, playing, setPlaying, toggle, now, duration, seek }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const black = useRef<HTMLDivElement>(null);
  const watch = useRef<HTMLDivElement>(null);
  const [t] = useState(() => motionValue(0));
  // Large from the first frame of growing to the last frame of shrinking.
  const [large, setLarge] = useState(false);
  useImperativeHandle(ref, () => video.current!, []);
  if (full && !large) setLarge(true);

  useLayoutEffect(() => {
    const v = video.current;
    if (!v) return;
    // Clear fullscreen transform/clipPath synchronously in the same commit that removes `.full`,
    // so the video never paints a frame as an untransformed `position: fixed; inset: 0` overlay.
    if (!large) {
      v.style.transform = "";
      v.style.clipPath = "";
      return;
    }
    if (!box.current) return;
    const small = box.current.getBoundingClientRect();
    const ratio = v.videoWidth / v.videoHeight || 16 / 9;
    const fit = (w: number, h: number) => Math.min(w, h * ratio);
    const wide = fit(innerWidth, innerHeight);
    const from = fit(small.width, small.height) / wide;
    const dx = small.left + small.width / 2 - innerWidth / 2;
    const dy = small.top + small.height / 2 - innerHeight / 2;
    const [ix, iy] = [(innerWidth - wide) / 2, (innerHeight - wide / ratio) / 2];
    const r = cssNumber("--r-video", 20) / from;
    const draw = (x: number) => {
      const rest = 1 - x;
      v.style.transform = x === 1 ? "" : `translate(${dx * rest}px, ${dy * rest}px) scale(${from + (1 - from) * x})`;
      v.style.clipPath = x === 1 ? "" : `inset(${iy}px ${ix}px round ${Math.max(0, r * rest)}px)`;
      if (black.current) black.current.style.opacity = `${Math.max(0, Math.min(1, x))}`;
    };
    draw(t.get());
    let cancelled = false;
    const off = t.on("change", draw);
    const run = animate(t, full ? 1 : 0, {
      ...spring(full ? PANE_OPEN : PANE_CLOSE),
      onComplete: () => {
        if (cancelled || full) return;
        setLarge(false);
      },
    });
    return () => {
      cancelled = true;
      off();
      run.stop();
    };
  }, [full, large, t]);

  // The bottom bar rises above the video for as long as that is large (and keeps its flat dark fill until shrinking ends).
  useLayoutEffect(() => {
    document.body.classList.toggle("watching", large);
    onWatching?.(large);
    return () => {
      document.body.classList.remove("watching");
      onWatching?.(false);
    };
  }, [large, onWatching]);

  useEffect(() => {
    if (!full) return;
    const was = document.activeElement as HTMLElement | null;
    const keyboard = !!was?.matches(":focus-visible");
    watch.current?.focus({ preventScroll: true });
    // The note stays where it is.
    const still = (e: WheelEvent) => !(e.target as Element).closest?.("#script") && e.preventDefault();
    addEventListener("wheel", still, { passive: false });
    return () => {
      removeEventListener("wheel", still);
      if (keyboard) was?.focus({ preventScroll: true });
      else (document.activeElement as HTMLElement | null)?.blur();
    };
  }, [full]);

  // While it plays and nothing moves, only the video is left on screen.
  useEffect(() => {
    if (!full || !playing) return;
    let timer = 0;
    const seen = () => {
      document.body.classList.remove("idle");
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        // Not while a menu or the transcript is open, or the keyboard is on a control.
        if (document.querySelector("#script, .popwrap [aria-expanded=true]") || document.activeElement?.matches("button:focus-visible, input:focus-visible")) seen();
        else document.body.classList.add("idle");
      }, IDLE_MS);
    };
    seen();
    const events = ["pointermove", "pointerdown", "keydown"] as const;
    events.forEach((k) => addEventListener(k, seen));
    return () => {
      clearTimeout(timer);
      events.forEach((k) => removeEventListener(k, seen));
      document.body.classList.remove("idle");
    };
  }, [full, playing]);

  return (
    // The video grows out of the bottom of the column, and the overview makes room as it does.
    <motion.div
      className="vidbox"
      initial={false}
      animate={{ height: shown || large ? "auto" : 0, opacity: shown || large ? 1 : 0, scale: shown || large ? 1 : 0.94 }}
      transition={spring("layout")}
      inert={!shown && !large}
    >
      <div ref={box} className={`vid ${large ? "full" : ""}`}>
        {large && <div ref={black} className="black" style={{ opacity: 0 }} />}
        <video
          ref={video}
          src={src}
          preload="metadata"
          playsInline
          // Right after a recording the file is still being written; try again shortly.
          onError={(e) => { const v = e.currentTarget; setTimeout(() => v.isConnected && v.load(), 1500); }}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
        />
        {!large && (
          <>
            <button className="round hide" aria-label={T.hideVideo} title={T.hideVideo} onClick={onHide}>
              <Icon n="x" />
            </button>
            <button className="round grow" aria-label={T.fullScreen} title={T.fullScreen} onClick={() => setFull(true)}>
              <Icon n="maximize-2" />
            </button>
          </>
        )}
        <AnimatePresence>
          {full && (
            <motion.div
              key="watch"
              ref={watch}
              className="watch"
              role="region"
              aria-label={T.fullScreen}
              tabIndex={-1}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0, transition: { duration: 0.16, ease: "easeOut" } }}
              transition={spring("control", 0.12)}
              onClick={(e) => e.target === e.currentTarget && toggle()}
            >
              <button className="pill leave" data-glass-host="" title={`${T.exitFull} (Esc)`} onClick={() => setFull(false)}>
                <Glass />
                <Icon n="minimize-2" />
                {T.exitFull}
              </button>
              <div className="seek">
                <span className="meter"><i style={{ transform: `scaleX(${duration ? Math.min(1, now / duration) : 0})` }} /></span>
                <input type="range" min={0} max={duration} step={100} value={Math.min(now, duration)} aria-label={T.seek} aria-valuetext={fmt(now)} onChange={(e) => seek(+e.target.value)} />
                <span>{fmt(duration)}</span>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
