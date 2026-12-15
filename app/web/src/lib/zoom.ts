import { animate } from "motion";
import { api } from "../api";
import { prepare, takeStyles } from "./note";
import type { TalkDetailResponse } from "../types";
import { ARRIVE, reduced, spring, springSamples, type Token, type Tune } from "./motion";
import { cssPx, equivRoundRadius } from "./tokens";

/**
 * A note opens out of its thumbnail on the list and closes back into it. The list remembers where the
 * thumbnail was; the note page grows from there. Everything else on the page fades in around it.
 */
let from: { id: string; rect: DOMRect; scroll: number; pic?: string } | null = null;
const loaded = new Map<string, TalkDetailResponse>();

export const remember = (id: string, thumb: Element | null, scroll = scrollY) =>
  (from = thumb ? { id, rect: thumb.getBoundingClientRect(), scroll, pic: thumb.querySelector("img")?.src } : null);
export const origin = (id: string) => (from?.id === id && innerWidth > 0 ? from : null);
export const listScroll = () => from?.scroll ?? 0;

/**
 * Fetch a talk before its page opens, and clean its note's pictures while the browser is idle, so opening
 * it needs no network and little work. The list warms up its talks this way; a hover warms one again.
 */
const asked = new Map<string, number>();
export function preload(id: string, fresh = 0): Promise<TalkDetailResponse | null> {
  if (Date.now() - (asked.get(id) ?? 0) < fresh && loaded.has(id)) return Promise.resolve(loaded.get(id)!);
  asked.set(id, Date.now());
  return api
    .talk(id)
    .then((d) => {
      loaded.set(id, d);
      warm(d);
      return d;
    })
    .catch(() => null);
}
/** The page shows this at once, then the live connection brings it up to date. */
export const takeLoaded = (id: string) => loaded.get(id) ?? null;

const idle = (fn: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 50));
function warm(d: TalkDetailResponse) {
  const note = d.frozenNote ?? d.finalNote ?? d.liveNote ?? d.draftNote;
  const blocks = [...(note?.blocks ?? [])];
  const step = () => {
    const t = performance.now();
    while (blocks.length && performance.now() - t < 8) prepare(takeStyles(blocks.shift()!.html || "").html);
    if (blocks.length) idle(step);
  };
  idle(step);
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function sampleAt(curve: { points: number[]; duration: number }, ms: number) {
  if (ms <= 0) return curve.points[0];
  if (ms >= curve.duration) return 1;
  const f = (ms / curve.duration) * (curve.points.length - 1);
  const i = Math.floor(f);
  const a = curve.points[i];
  const b = curve.points[Math.min(i + 1, curve.points.length - 1)];
  return a + (b - a) * (f - i);
}

interface FlightPose {
  cx: number;
  cy: number;
  sc: number;
  tall: number;
  screenR: number;
}

/*
 * Build a compositor-driven 60 Hz WAAPI keyframe path for opening:
 * - Items near the top of the list glide nearly flat and direct (no upward hook).
 * - Items lower on the screen swoop gently downward-then-up on open.
 * - Also returns a `poseAt(ms)` sampler so interrupting mid-open can hand off to a
 *   fresh forward-spring close from the exact current visual position (fast start, soft landing).
 */
function buildOpenPath(el: HTMLElement, thumb: DOMRect, page: DOMRect) {
  const s0 = thumb.width / page.width;
  const thumbH = thumb.height / s0;
  const totalH = el.offsetHeight;
  const shown = Math.min(totalH, innerHeight - Math.max(0, page.top));

  const thumbCx = thumb.left + thumb.width / 2;
  const thumbCy = thumb.top + thumb.height / 2;
  const pageCx = page.left + page.width / 2;
  const pageCy = page.top + shown / 2;

  const yNorm = clamp(thumbCy / Math.max(1, innerHeight), 0, 1);
  const low = clamp((yNorm - 0.32) / 0.68, 0, 1);
  const dist = Math.hypot(pageCx - thumbCx, pageCy - thumbCy) / Math.max(1, Math.hypot(innerWidth, innerHeight));

  const growDur = 0.39 + dist * 0.055 + rand(-0.012, 0.012);
  const xDur = growDur * (0.93 - 0.06 * low + rand(-0.02, 0.02));
  const yDur = growDur * (0.98 + 0.03 * low + rand(-0.02, 0.02));

  const arcY = low < 0.05 ? rand(-3, 7) : (14 + 38 * low) * rand(0.82, 1.18);
  const side = thumbCx < pageCx ? -1 : 1;
  const arcX = low < 0.05 ? rand(-5, 5) : side * (5 + 14 * low) * rand(0.75, 1.25);

  // Critically damped (bounce: 0) with high stiffness: brisk acceleration, zero overshoot.
  const sCurve = springSamples(["navigation", { duration: growDur, bounce: 0 }]);
  const xCurve = springSamples(["navigation", { duration: xDur, bounce: 0 }]);
  const yCurve = springSamples(["navigation", { duration: yDur, bounce: 0 }]);

  const duration = Math.max(sCurve.duration, xCurve.duration, yCurve.duration);
  const steps = Math.max(24, Math.round(duration / (1000 / 60)));

  const rEquiv = equivRoundRadius(cssPx("--r-thumb", 18));

  const poseAt = (ms: number): FlightPose => {
    const ps = sampleAt(sCurve, ms);
    const px = sampleAt(xCurve, ms);
    const py = sampleAt(yCurve, ms);
    const u = clamp(ps, 0, 1);
    const belly = Math.sin(Math.PI * Math.pow(u, 0.78));
    return {
      cx: thumbCx + (pageCx - thumbCx) * px + arcX * belly,
      cy: thumbCy + (pageCy - thumbCy) * py + arcY * belly,
      sc: Math.max(0.01, s0 + (1 - s0) * ps),
      tall: Math.max(1, thumbH + (shown - thumbH) * ps),
      screenR: Math.max(0, rEquiv * (1 - ps)),
    };
  };

  const frames: Keyframe[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = poseAt((i / steps) * duration);
    const left = p.cx - (page.width * p.sc) / 2;
    const screenTop = p.cy - (p.tall * p.sc) / 2;
    const tx = left - page.left;
    const ty = screenTop - page.top;
    const r = p.screenR / p.sc;
    frames.push({
      translate: `${tx.toFixed(2)}px ${ty.toFixed(2)}px`,
      scale: `${p.sc.toFixed(5)}`,
      clipPath: `inset(0px 0px ${Math.max(0, totalH - p.tall).toFixed(1)}px 0px round ${r.toFixed(2)}px)`,
    });
  }

  return { frames, duration, s0, thumbH, shown, poseAt };
}

/*
 * Build a forward-spring closing path from ANY starting pose (either fully open or mid-open interrupt)
 * directly to the thumbnail slot. Always starts responsively and lands softly, never playing a spring backwards.
 */
function buildClosePath(el: HTMLElement, from: FlightPose, thumb: DOMRect, page: DOMRect, top: number) {
  const s0 = thumb.width / page.width;
  const thumbH = thumb.height / s0;
  const totalH = el.offsetHeight;
  const shown = Math.min(totalH - top, innerHeight - Math.max(0, page.top));

  const thumbCx = thumb.left + thumb.width / 2;
  const thumbCy = thumb.top + thumb.height / 2;

  const yNorm = clamp(thumbCy / Math.max(1, innerHeight), 0, 1);
  const low = clamp((yNorm - 0.32) / 0.68, 0, 1);
  const dist = Math.hypot(from.cx - thumbCx, from.cy - thumbCy) / Math.max(1, Math.hypot(innerWidth, innerHeight));
  const travel = clamp((from.sc - s0) / Math.max(0.001, 1 - s0), 0.15, 1);

  const growDur = 0.19 + 0.13 * travel + dist * 0.035 + rand(-0.01, 0.01);
  const xDur = growDur * (0.96 + rand(-0.02, 0.02));
  const yDur = growDur * (0.95 + rand(-0.02, 0.02));

  const arcY = (low < 0.05 ? rand(-3, 4) : (-5 - 12 * low) * rand(0.75, 1.2)) * travel;
  const side = thumbCx < from.cx ? 1 : -1;
  const arcX = (low < 0.05 ? rand(-4, 4) : side * (4 + 10 * low) * rand(0.75, 1.25)) * travel;

  const sCurve = springSamples(["navigation", { duration: growDur, bounce: 0 }]);
  const xCurve = springSamples(["navigation", { duration: xDur, bounce: 0 }]);
  const yCurve = springSamples(["navigation", { duration: yDur, bounce: 0 }]);

  const duration = Math.max(sCurve.duration, xCurve.duration, yCurve.duration);
  const steps = Math.max(20, Math.round(duration / (1000 / 60)));
  const rEquiv = equivRoundRadius(cssPx("--r-thumb", 18));
  const frames: Keyframe[] = [];

  for (let i = 0; i <= steps; i++) {
    const ms = (i / steps) * duration;
    const vs = sampleAt(sCurve, ms);
    const vx = sampleAt(xCurve, ms);
    const vy = sampleAt(yCurve, ms);
    const belly = Math.sin(Math.PI * clamp(vs, 0, 1));

    const sc = Math.max(0.01, from.sc + (s0 - from.sc) * vs);
    const tall = Math.max(1, from.tall + (thumbH - from.tall) * vs);
    const cx = from.cx + (thumbCx - from.cx) * vx + arcX * belly;
    const cy = from.cy + (thumbCy - from.cy) * vy + arcY * belly;

    const left = cx - (page.width * sc) / 2;
    const screenTop = cy - (tall * sc) / 2;
    const tx = left - page.left;
    const ty = screenTop - page.top - top * sc;
    const screenR = Math.max(0, from.screenR + (rEquiv - from.screenR) * vs);
    const r = screenR / sc;

    frames.push({
      translate: `${tx.toFixed(2)}px ${ty.toFixed(2)}px`,
      scale: `${sc.toFixed(5)}`,
      clipPath: `inset(${top.toFixed(1)}px 0px ${Math.max(0, totalH - top - tall).toFixed(1)}px 0px round ${r.toFixed(2)}px)`,
    });
  }

  return { frames, duration, s0, thumbH, shown };
}

/** Mounts the thumbnail cover & card border over `#note` so it crossfades seamlessly like an iOS app launch. */
function mountOverlay(el: HTMLElement, top: number, s0: number, thumbH: number, shown: number, pic?: string) {
  const rThumb = cssPx("--r-thumb", 18);
  const strokeThin = cssPx("--stroke-thin", 1.5);
  let cover: HTMLDivElement | null = null;
  if (pic) {
    cover = document.createElement("div");
    cover.className = "zoom-cover";
    cover.style.top = `${top}px`;
    cover.style.height = `${Math.max(shown, thumbH)}px`;
    const img = document.createElement("img");
    img.src = pic;
    img.alt = "";
    // Match `.thumb` padding (strokeThin) + `.thumb img` padding (4px 2px) so handover is pixel-identical.
    img.style.padding = `${(4 + strokeThin) / s0}px ${(2 + strokeThin) / s0}px`;
    cover.appendChild(img);
    el.appendChild(cover);
  }

  const ring = document.createElement("div");
  ring.className = "zoom-ring";
  ring.style.top = `${top}px`;
  ring.style.height = `${thumbH}px`;
  ring.style.setProperty("--r", `${rThumb / s0}px`);
  ring.style.setProperty("--bw", `${strokeThin / s0}px`);
  ring.style.setProperty("--bc", "var(--line)");
  el.appendChild(ring);

  return {
    cover,
    ring,
    cleanup: () => {
      cover?.remove();
      ring.remove();
    },
  };
}

interface ActiveOpen {
  id: string;
  main: Animation;
  anims: Animation[];
  revealAnims: Animation[];
  cover: HTMLDivElement | null;
  ring: HTMLDivElement;
  cleanup: () => void;
  page: DOMRect;
  duration: number;
  poseAt: (ms: number) => FlightPose;
  interrupted: boolean;
}
const activeOpens = new WeakMap<HTMLElement, ActiveOpen>();
let aroundAnims: ReturnType<typeof animate>[] = [];
let unlockScroll: (() => void) | null = null;

function lockScroll() {
  unlockScroll?.();
  const stop = (e: Event) => e.preventDefault();
  addEventListener("wheel", stop, { passive: false, capture: true });
  addEventListener("touchmove", stop, { passive: false, capture: true });
  unlockScroll = () => {
    removeEventListener("wheel", stop, true);
    removeEventListener("touchmove", stop, true);
    unlockScroll = null;
  };
}

function stopAround() {
  aroundAnims.forEach((a) => a.stop());
  aroundAnims = [];
}

/** Cancel any in-flight zoom on `el` (e.g. when Talk unmounts mid-transition). */
export function cancelZoom(el: HTMLElement | null) {
  stopAround();
  unlockScroll?.();
  if (!el) return;
  const open = activeOpens.get(el);
  if (open) {
    open.interrupted = true;
    activeOpens.delete(el);
    open.anims.forEach((a) => a.cancel());
    open.revealAnims.forEach((a) => a.cancel());
    open.cleanup();
  }
}

/**
 * Overlapping top-to-bottom fade-in wave for visible blocks inside `#note`.
 * Starts mid-zoom right as the thumbnail cover begins dissolving, with short staggers
 * so blocks fade in synchronously in a smooth cascade rather than one-after-another.
 */
function cascadeBlocks(el: HTMLElement, pageTop: number): Animation[] {
  const nodes = el.querySelectorAll<HTMLElement>(":scope > h1, :scope > .tipwrap, .part > h2, .blk, .script > p");
  const cutoff = innerHeight + 240;
  const visible: HTMLElement[] = [];
  for (const n of nodes) {
    if (n.getBoundingClientRect().top - pageTop >= cutoff) break;
    visible.push(n);
    if (visible.length >= 12) break;
  }
  return visible.map((node, i) => {
    node.style.willChange = "opacity, transform";
    const anim = node.animate(
      [
        { opacity: 0, translate: "0 28px", scale: "0.985" },
        { opacity: 1, translate: "0 0", scale: "1" },
      ],
      {
        duration: 440,
        delay: 60 + i * 95,
        easing: "cubic-bezier(0.2, 0.9, 0.25, 1)",
        fill: "backwards",
      },
    );
    const done = () => node.style.removeProperty("will-change");
    anim.onfinish = done;
    anim.oncancel = done;
    return anim;
  });
}

const clear = (el: HTMLElement) => ["transform", "translate", "scale", "transform-origin", "clip-path", "opacity", "will-change"].forEach((k) => el.style.removeProperty(k));

/** The parts around the note: they come in from the sides once the note is on its way. */
function around(on: boolean) {
  stopAround();
  const parts: [string, Record<string, number[]>][] = [
    ["#page > .left", { x: [-28, 0] }],
    ["#page > .rail", { x: [28, 0] }],
    ["#bar", { y: [36, 0] }],
  ];
  return Promise.all(
    parts.map(([sel, move]) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return;
      // On exit, animate from current opacity/position (no forced 1 start) so interrupting mid-open never flashes.
      const go = on
        ? { opacity: [0, 1], ...move }
        : { opacity: 0, ...Object.fromEntries(Object.entries(move).map(([k, v]) => [k, v[0] * 0.6])) };
      const ctrl = animate(el, go, on ? spring(["navigation", { duration: 0.4, bounce: 0 }], 0.1) : spring("microInteraction"));
      aroundAnims.push(ctrl);
      return ctrl.finished;
    }),
  );
}

/**
 * The zoom runs as a browser animation of transform and clip-path, not frame by frame in script: the note
 * renders while it grows, which keeps the page busy for a moment, and the browser keeps the motion smooth
 * through that. The thumbnail launches first and crossfades smoothly into the real note mid-flight.
 * Returns `true` if the open completed normally, or `false` if it was interrupted/cancelled.
 */
export async function zoomIn(el: HTMLElement, id: string): Promise<boolean> {
  const o = origin(id);
  if (reduced() || !o) {
    around(true);
    await animate(el, { opacity: [0, 1], y: [24, 0] }, spring(ARRIVE)).finished;
    clear(el);
    return true;
  }
  scrollTo({ top: 0, behavior: "instant" });
  const page = el.getBoundingClientRect();
  const { frames, duration, s0, thumbH, shown, poseAt } = buildOpenPath(el, o.rect, page);
  const { cover, ring, cleanup } = mountOverlay(el, 0, s0, thumbH, shown, o.pic);

  el.style.transformOrigin = "0 0";
  el.style.willChange = "transform, clip-path";
  around(true);

  const main = el.animate(frames, { duration, easing: "linear", fill: "forwards" });
  const ringAnim = ring.animate(
    [
      { opacity: 1, offset: 0 },
      { opacity: 1, offset: 0.04 },
      { opacity: 0, offset: 0.18 },
      { opacity: 0, offset: 1 },
    ],
    { duration, easing: "ease-out", fill: "forwards" },
  );
  const anims: Animation[] = [main, ringAnim];
  if (cover) {
    anims.push(
      cover.animate(
        [
          { opacity: 1, offset: 0 },
          { opacity: 1, offset: 0.05 },
          { opacity: 0, offset: 0.24 },
          { opacity: 0, offset: 1 },
        ],
        { duration, easing: "cubic-bezier(0.35, 0, 0.25, 1)", fill: "forwards" },
      ),
    );
  }
  const revealAnims = cascadeBlocks(el, page.top);

  const flight: ActiveOpen = { id, main, anims, revealAnims, cover, ring, cleanup, page, duration, poseAt, interrupted: false };
  activeOpens.set(el, flight);

  try {
    await main.finished.catch(() => {});
  } finally {
    if (activeOpens.get(el) === flight) activeOpens.delete(el);
    if (!flight.interrupted) {
      anims.forEach((x) => x.cancel());
      cleanup();
      clear(el);
    }
  }
  return !flight.interrupted;
}

export async function zoomOut(el: HTMLElement, id: string) {
  const o = origin(id);
  around(false);
  if (reduced() || !o) {
    await animate(el, { opacity: 0, y: 16 }, spring("microInteraction")).finished;
    return;
  }

  // If the note is still opening (even on the first frame or near the end of its spring tail),
  // sample its exact current visual pose and launch a fresh forward closing spring straight home.
  const opening = activeOpens.get(el);
  let page: DOMRect;
  let top: number;
  let startPose: FlightPose;
  let cover: HTMLDivElement | null;
  let ring: HTMLDivElement;
  let startCoverOp = 0;
  let startRingOp = 0;

  if (opening && opening.id === id && opening.main.playState !== "finished" && opening.main.playState !== "idle") {
    opening.interrupted = true;
    activeOpens.delete(el);
    const cur = clamp(Number(opening.main.currentTime ?? 0), 0, opening.duration);
    startCoverOp = opening.cover ? clamp(Number(getComputedStyle(opening.cover).opacity), 0, 1) : 0;
    startRingOp = clamp(Number(getComputedStyle(opening.ring).opacity), 0, 1);
    opening.anims.forEach((a) => a.cancel());
    opening.revealAnims.forEach((a) => a.cancel());
    if (cur <= 12) {
      opening.cleanup();
      return;
    }
    page = opening.page;
    top = 0;
    startPose = opening.poseAt(cur);
    cover = opening.cover;
    ring = opening.ring;
  } else {
    page = el.getBoundingClientRect();
    top = Math.max(0, -page.top);
    const shown = Math.min(el.offsetHeight - top, innerHeight - Math.max(0, page.top));
    startPose = {
      cx: page.left + page.width / 2,
      cy: page.top + top + shown / 2,
      sc: 1,
      tall: shown,
      screenR: 0,
    };
    const s0 = o.rect.width / page.width;
    const mounted = mountOverlay(el, top, s0, o.rect.height / s0, shown, o.pic);
    cover = mounted.cover;
    ring = mounted.ring;
  }

  const { frames, duration } = buildClosePath(el, startPose, o.rect, page, top);

  // Pin `#note` (and `.rail` so it doesn't shift grid columns while fading out) to viewport coordinates,
  // and absorb residual trackpad momentum scroll so scrolling before/during exit can never drag the animation away.
  lockScroll();
  const railEl = el.parentElement?.querySelector<HTMLElement>(":scope > .rail");
  if (railEl) {
    const rr = railEl.getBoundingClientRect();
    Object.assign(railEl.style, { position: "fixed", left: `${rr.left}px`, top: `${rr.top}px`, width: `${rr.width}px`, height: `${rr.height}px` });
  }
  Object.assign(el.style, {
    position: "fixed",
    left: `${page.left}px`,
    top: `${page.top}px`,
    width: `${page.width}px`,
    margin: "0",
    zIndex: "40",
    transformOrigin: "0 0",
    willChange: "transform, clip-path",
  });

  const main = el.animate(frames, { duration, easing: "linear", fill: "forwards" });
  ring.animate(
    [
      { opacity: startRingOp, offset: 0 },
      { opacity: startRingOp, offset: startRingOp > 0.05 ? 0.04 : 0.24 },
      { opacity: 1, offset: 0.68 },
      { opacity: 1, offset: 1 },
    ],
    { duration, easing: "ease-out", fill: "forwards" },
  );
  if (cover) {
    cover.animate(
      [
        { opacity: startCoverOp, offset: 0 },
        { opacity: startCoverOp, offset: startCoverOp > 0.05 ? 0.03 : 0.04 },
        { opacity: 1, offset: 0.4 },
        { opacity: 1, offset: 1 },
      ],
      { duration, easing: "cubic-bezier(0.25, 0.1, 0.25, 1)", fill: "forwards" },
    );
  } else {
    el.animate([{ opacity: 1 }, { opacity: 0.2 }], { duration: Math.round(duration * 0.55), delay: Math.round(duration * 0.45), easing: "ease-in", fill: "forwards" });
  }

  // Wait for the full spring settle so the card lands pixel-flush on `.thumb` with zero snap or flash.
  try {
    await Promise.race([main.finished.catch(() => {}), new Promise((r) => setTimeout(r, duration + 100))]);
  } finally {
    unlockScroll?.();
  }
}
