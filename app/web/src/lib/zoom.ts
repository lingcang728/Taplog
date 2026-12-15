import { animate } from "motion";
import { api } from "../api";
import { prepare, takeStyles } from "./note";
import type { TalkDetailResponse } from "../types";
import { ARRIVE, reduced, spring, springCss, type Token, type Tune } from "./motion";

/**
 * A note opens out of its thumbnail on the list and closes back into it. The list remembers where the
 * thumbnail was; the note page grows from there. Everything else on the page fades in around it.
 */
let from: { id: string; rect: DOMRect; scroll: number; pic?: string } | null = null;
const loaded = new Map<string, TalkDetailResponse>();

export const remember = (id: string, thumb: Element | null) =>
  (from = thumb ? { id, rect: thumb.getBoundingClientRect(), scroll: scrollY, pic: thumb.querySelector("img")?.src } : null);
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

/*
 * Where the note is and how big it is move on two slightly different springs, as windows do on the Mac:
 * the position arrives a little ahead of the size, so the path bends gently instead of running straight.
 * The size settles with a bounce too small to see as one; it only makes the landing feel physical.
 */
const OPEN_MOVE: [Token, Tune] = ["navigation", { duration: 0.44, bounce: 0 }];
const OPEN_GROW: [Token, Tune] = ["navigation", { duration: 0.54, bounce: 0.04 }];
const CLOSE_MOVE: [Token, Tune] = ["navigation", { duration: 0.34, bounce: 0 }];
const CLOSE_GROW: [Token, Tune] = ["navigation", { duration: 0.4, bounce: 0 }];

type Pose = ReturnType<typeof at>;
/** Position on one spring; size, and the window onto the note that goes with it, on the other. */
function fly(el: HTMLElement, a: Pose, b: Pose, move: [Token, Tune], grow: [Token, Tune], fill?: FillMode) {
  return [
    el.animate([{ translate: a.translate }, { translate: b.translate }], { ...springCss(move), fill }),
    el.animate([{ scale: a.scale, clipPath: a.clipPath }, { scale: b.scale, clipPath: b.clipPath }], { ...springCss(grow), fill }),
  ];
}

/**
 * The note somewhere between its thumbnail (p = 0) and its place on the page (p = 1), as styles.
 * `top` is the first line of the note that is on screen; that line travels to the top of the thumbnail,
 * and only as much of the note as the thumbnail shows stays uncovered.
 * Every number here is linear in p, so the browser can tween between the two ends by itself.
 */
function at(el: HTMLElement, thumb: DOMRect, page: DOMRect, top: number, p: number) {
  const s0 = thumb.width / page.width;
  const sc = s0 + (1 - s0) * p;
  const shown = Math.min(el.offsetHeight - top, innerHeight - Math.max(0, page.top));
  const tall = thumb.height / s0 + (shown - thumb.height / s0) * p;
  const screenTop = thumb.top + (page.top + top - thumb.top) * p;
  const tx = (thumb.left - page.left) * (1 - p);
  const ty = screenTop - page.top - top * sc;
  const r = (15 * (1 - p)) / sc;
  return {
    translate: `${tx}px ${ty}px`,
    scale: `${sc}`,
    clipPath: `inset(${top}px 0px ${Math.max(0, el.offsetHeight - top - tall)}px 0px round ${r}px)`,
  };
}
const clear = (el: HTMLElement) => ["transform", "translate", "scale", "transform-origin", "clip-path", "opacity"].forEach((k) => el.style.removeProperty(k));

/** The parts around the note: they come in from the sides once the note is on its way. */
function around(on: boolean) {
  const parts: [string, Record<string, number[]>][] = [
    ["#page > .left", { x: [-28, 0] }],
    ["#page > .rail", { x: [28, 0] }],
    ["#bar", { y: [36, 0] }],
  ];
  return Promise.all(
    parts.map(([sel, move]) => {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) return;
      const go = on ? { opacity: [0, 1], ...move } : { opacity: [1, 0], ...Object.fromEntries(Object.entries(move).map(([k, v]) => [k, [0, v[0] * 0.6]])) };
      return animate(el, go, on ? spring(ARRIVE, 0.1) : spring("microInteraction")).finished;
    }),
  );
}

/**
 * The zoom runs as a browser animation of transform and clip-path, not frame by frame in script: the note
 * renders while it grows, which keeps the page busy for a moment, and the browser keeps the motion smooth
 * through that. No visible bounce: the note should land, not wobble.
 */
export async function zoomIn(el: HTMLElement, id: string) {
  const o = origin(id);
  if (reduced() || !o) {
    around(true);
    await animate(el, { opacity: [0, 1], y: [24, 0] }, spring(ARRIVE)).finished;
    return clear(el);
  }
  scrollTo({ top: 0, behavior: "instant" });
  const page = el.getBoundingClientRect();
  const [a, b] = [at(el, o.rect, page, 0, 0), at(el, o.rect, page, 0, 1)];
  el.style.transformOrigin = "0 0";
  around(true);
  const runs = fly(el, a, b, OPEN_MOVE, OPEN_GROW);
  await Promise.all(runs.map((x) => x.finished.catch(() => {})));
  runs.forEach((x) => x.cancel());
  clear(el);
}

export async function zoomOut(el: HTMLElement, id: string) {
  const o = origin(id);
  around(false);
  if (reduced() || !o) {
    await animate(el, { opacity: 0, y: 16 }, spring("microInteraction")).finished;
    return;
  }
  const page = el.getBoundingClientRect();
  const top = Math.max(0, -page.top);
  const [a, b] = [at(el, o.rect, page, top, 1), at(el, o.rect, page, top, 0)];
  el.style.transformOrigin = "0 0";
  animate(el, { opacity: [1, 0.2] }, { duration: 0.14, delay: 0.2, ease: "easeIn" });
  // Hand over to the list once the note is visibly back at the thumbnail, not when the spring is at rest.
  const runs = fly(el, a, b, CLOSE_MOVE, CLOSE_GROW, "forwards");
  await Promise.race([runs[1].finished.catch(() => {}), new Promise((r) => setTimeout(r, 400))]);
}
