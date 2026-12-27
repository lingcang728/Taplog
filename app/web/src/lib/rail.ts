import { animate } from "motion";
import type { LiveQuestion, SourceKind } from "../types";
import { Spring, spring } from "./motion";
import { type Spot, spotAt } from "./note";
import { capsulePath, sideCapsulePath, smoothPath } from "./shape";
import { fmt, saved, T } from "./text";

/** What the overview needs to know. Read again on every draw, so it never goes stale. */
export interface RailData {
  spots: Spot[];
  section: string;
  hover: HTMLElement | null;
  now: number;
  duration: number;
  live: boolean;
  questions: LiveQuestion[];
}
export interface RailActions {
  play: (ms: number, spot?: Spot) => void;
  /** Move the sound while the handle is dragged, without starting it or moving the page. */
  seek: (ms: number) => void;
  ask: () => void;
  /** The label for a part or a time, right beside the bar; `right` is the window's x where it ends. */
  tip: (at: { right: number; y: number } | null, text?: string, color?: string) => void;
}

const PAD = 4;
const BAR = 24;
const HANDLE = 18;

/** A line from a part of the note to the time it was spoken, with its own springs. */
interface Line {
  spot: Spot;
  alpha: Spring;
  draw: Spring;
  /** When this line may start drawing; lines from one block start one after another. */
  from: number;
  wanted: boolean;
}

/**
 * The overview on the right: a true miniature of the note, the talk as a vertical bar, and a line from
 * each part of the current section to the time it was spoken. Drawing method from tidb-notes-demo.html.
 *
 * The miniature keeps one scale. A note taller than the column scrolls inside it, the way the code
 * overview in VS Code does, so a long note never gets squashed.
 */
export class Rail {
  private width = saved.get("railWidth", 124);
  private pending = 0;
  private pendingMini = 0;
  private miniTimer = 0;
  private lastMini = 0;
  private miniEvery = 110;
  private ticking = 0;
  private last = 0;
  private colors: Record<string, string> = {};
  private off: (() => void)[] = [];
  private lines = new Map<string, Line>();
  private handle = new Spring(PAD, PAD, "control");
  private outline = new Spring(0, 0, "microInteraction");
  private outlined: HTMLElement | null = null;
  private dragging: number | null = null;
  private stageW = 0;
  private lensKey = "";
  private handleKey = "";
  private lastBase = "";
  private lastLines = "";
  private base: SVGGElement;
  private front: SVGGElement;
  /** Outlines of the parts on the bar. They change only with the talk, so a scroll must not work them out again. */
  private shapes = new Map<string, string>();

  constructor(
    private note: HTMLElement,
    private stage: HTMLElement,
    private mini: HTMLCanvasElement,
    private map: SVGSVGElement,
    private miniLens: HTMLElement,
    private railHandle: HTMLElement,
    private grip: HTMLElement,
    private data: () => RailData,
    private act: RailActions
  ) {
    // What changes with the talk, and what moves with the page.
    map.innerHTML = "<g></g><g></g>";
    [this.base, this.front] = [...map.children] as [SVGGElement, SVGGElement];
    this.syncColors();
    // The note changing size means a new miniature; the column changing height (the video opening)
    // only moves it, which is cheap enough to do on every frame of the animation.
    const noteSeen = new ResizeObserver(() => this.refresh());
    noteSeen.observe(note);
    const stageSeen = new ResizeObserver(() => (stage.clientWidth !== this.stageW ? this.refresh() : this.drawMap()));
    stageSeen.observe(stage);
    this.off.push(() => (noteSeen.disconnect(), stageSeen.disconnect()));
    this.listen();
  }

  destroy() {
    cancelAnimationFrame(this.pending);
    cancelAnimationFrame(this.pendingMini);
    clearTimeout(this.miniTimer);
    this.off.forEach((f) => f());
  }

  /** Read the live palette from the note itself so the rail never keeps stale colours. */
  private syncColors() {
    const root = this.note.querySelector<HTMLElement>(".notebody") ?? this.note;
    const css = getComputedStyle(root);
    const val = (k: string) => css.getPropertyValue(k).trim();
    const theme = val("--theme") || val("--main");
    // The main kind follows the talk palette; caveat/again/example keep their semantic tokens.
    this.colors.main = theme;
    this.colors.again = val("--again");
    this.colors.caveat = val("--caveat");
    this.colors.example = val("--example");
    this.colors.ink = val("--ink");
    this.colors.rec = val("--rec");
    this.colors.track = val("--track");
  }

  refresh() {
    this.syncColors();
    if (!this.pending)
      this.pending = requestAnimationFrame(() => {
        this.pending = 0;
        this.drawMap();
      });
    // Don't spend CPU rebuilding the miniature while the rail is hidden (Ask panel open).
    if (document.body.classList.contains("asking")) return;
    // The miniature is expensive to paint; while a block streams we only need it a few times a second.
    if (!this.pendingMini)
      this.pendingMini = requestAnimationFrame(() => {
        this.pendingMini = 0;
        if (document.body.classList.contains("asking")) return;
        const wait = Math.max(0, this.miniEvery - (performance.now() - this.lastMini));
        const paint = () => {
          if (document.body.classList.contains("asking")) return;
          const t = performance.now();
          this.drawMini();
          this.lastMini = performance.now();
          // It walks the whole note, so in a long one it must not take time from the words being written.
          this.miniEvery = Math.min(1500, Math.max(110, (this.lastMini - t) * 12));
        };
        if (wait <= 0) paint();
        else {
          clearTimeout(this.miniTimer);
          this.miniTimer = window.setTimeout(() => {
            this.miniTimer = 0;
            paint();
          }, wait);
        }
      });
  }

  /** The top of the miniature, for the talk list. */
  thumb(): Promise<Blob | null> {
    const g = this.geo();
    const d = devicePixelRatio || 1;
    const out = document.createElement("canvas");
    out.width = 168;
    out.height = 192;
    const c = out.getContext("2d")!;
    c.fillStyle = getComputedStyle(this.note).backgroundColor;
    c.fillRect(0, 0, 168, 192);
    const side = g.w * d;
    c.drawImage(this.mini, 0, 0, side, (side * 192) / 168, 0, 0, 168, 192);
    return new Promise((ok) => out.toBlob(ok, "image/png"));
  }

  private geo() {
    const r = this.note.getBoundingClientRect();
    const top = r.top + scrollY;
    // Use the note's real bottom. The old formula used the last blocks and divided lift by the
    // page's maximum scroll, so adding content above made the whole mini-map jump around.
    const end = r.bottom + scrollY;
    const w = Math.max(84, Math.min(this.stage.clientWidth - 84, this.width));
    const H = this.stage.clientHeight - PAD * 2;
    const s = (w - 16) / Math.max(1, r.width);
    const full = Math.max(1, (end - top) * s);
    // As in VS Code: a miniature taller than the column scrolls by the same share as the page. At the top of
    // the page its top shows, at the end its end, and the frame travels the whole column in between.
    const most = Math.max(1, document.documentElement.scrollHeight - innerHeight);
    const over = Math.max(0, full - H);
    const lift = over * Math.max(0, Math.min(1, scrollY / most));
    return {
      top, end, w, H, s, full, lift, most,
      /** Where the frame's top stands on screen for a scroll position, and the scroll position that puts it there. */
      frameAt: (scroll: number) => PAD + (scroll - top) * s - (over * scroll) / most,
      scrollFor: (y: number) => Math.max(0, Math.min(most, (y - PAD + top * s) / Math.max(0.004, s - over / most))),
      x: (px: number) => 8 + (px - r.left) * s,
      /** Inside the miniature picture. */
      my: (docY: number) => Math.max(0, Math.min(end - top, docY - top)) * s,
      /** On screen, inside the column. */
      y: (docY: number) => PAD + Math.max(0, Math.min(end - top, docY - top)) * s - lift,
    };
  }

  private drawMini() {
    const { note, mini, stage } = this;
    const [W, H] = [stage.clientWidth, stage.clientHeight];
    if (!W || !H) return;
    this.stageW = W;
    const g = this.geo();
    if (!Number.isFinite(g.s) || g.s <= 0) return;
    const d = devicePixelRatio || 1;
    const c = mini.getContext("2d")!;
    const tall = Math.ceil(g.full) + 2;
    mini.width = g.w * d;
    mini.height = tall * d;
    mini.style.width = `${g.w}px`;
    mini.style.height = `${tall}px`;
    (mini.parentElement as HTMLElement).style.width = `${g.w}px`;
    this.grip.style.left = `${g.w}px`;
    c.setTransform(d, 0, 0, d, 0, 0);
    // The sheet itself, so that white and light grey things on it stand out as they do in the note.
    c.fillStyle = getComputedStyle(note).backgroundColor;
    c.fillRect(0, 0, g.w, tall);
    const clear = (v: string) => !v || v === "none" || v === "transparent" || /[,/] ?0\)$/.test(v);
    const box = (r: DOMRect, radius: number) =>
      new Path2D(smoothPath(g.x(r.left), g.my(r.top + scrollY), Math.max(1.5, r.width * g.s), Math.max(1.5, r.height * g.s), radius));

    for (const el of note.querySelectorAll<HTMLElement>(".blk, .iu-card, .iu-badge, .iu-stat, .iu-progress, .iu-svg, .iu-table, .iu-code, .iu-bubble, h1")) {
      if (el.closest("svg")) continue;
      const s = getComputedStyle(el);
      if (clear(s.backgroundColor) || el.matches(".playing")) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      c.fillStyle = s.backgroundColor;
      c.fill(box(r, 3));
    }
    for (const svg of note.querySelectorAll<SVGSVGElement>(".body svg")) {
      const r = svg.getBoundingClientRect();
      if (!r.width) continue;
      if (svg.classList.contains("i")) {
        c.fillStyle = getComputedStyle(svg).color;
        c.beginPath();
        c.arc(g.x(r.left + r.width / 2), g.my(r.top + r.height / 2 + scrollY), Math.max(1.4, (r.width * g.s) / 3), 0, 7);
        c.fill();
        continue;
      }
      for (const el of svg.querySelectorAll<SVGGeometryElement>("rect, path, circle, line, polyline, ellipse, polygon")) {
        if (el.closest("defs")) continue;
        const s = getComputedStyle(el);
        if (!clear(s.fill) && el.tagName !== "line") {
          c.fillStyle = s.fill;
          c.fill(box(el.getBoundingClientRect(), el.tagName === "circle" ? 99 : 2));
        } else if (!clear(s.stroke)) {
          const m = el.getScreenCTM();
          if (!m) continue;
          c.beginPath();
          if (el.tagName === "line") {
            const ln = el as SVGLineElement;
            const p0 = new DOMPoint(ln.x1.baseVal.value, ln.y1.baseVal.value).matrixTransform(m);
            const p1 = new DOMPoint(ln.x2.baseVal.value, ln.y2.baseVal.value).matrixTransform(m);
            c.moveTo(g.x(p0.x), g.my(p0.y + scrollY));
            c.lineTo(g.x(p1.x), g.my(p1.y + scrollY));
          } else {
            const len = el.getTotalLength();
            if (!len) continue;
            const steps = 6;
            for (let i = 0; i <= steps; i++) {
              const p = el.getPointAtLength((len * i) / steps).matrixTransform(m);
              if (i === 0) c.moveTo(g.x(p.x), g.my(p.y + scrollY));
              else c.lineTo(g.x(p.x), g.my(p.y + scrollY));
            }
          }
          c.strokeStyle = s.stroke;
          c.lineWidth = 1.2;
          c.stroke();
        }
      }
    }
    // Words become short bars, one per line of text.
    const walker = document.createTreeWalker(note, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const done = new Set<string>();
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement!;
      if (!walker.currentNode.nodeValue!.trim() || el.closest("style, svg, .tip, .listen")) continue;
      const s = getComputedStyle(el);
      const size = parseFloat(s.fontSize);
      const thick = size >= 24 ? 3 : size >= 18.5 ? 2 : 1.4;
      range.selectNodeContents(walker.currentNode);
      c.fillStyle = s.color;
      c.globalAlpha = size >= 24 ? 1 : size >= 18.5 ? 0.75 : 0.36;
      for (const r of range.getClientRects()) {
        const key = `${Math.round(r.left)},${Math.round(r.top)}`;
        if (r.width < 3 || done.has(key)) continue;
        done.add(key);
        c.beginPath();
        c.roundRect(g.x(r.left), g.my(r.top + r.height / 2 + scrollY) - thick / 2, r.width * g.s, thick, thick / 2);
        c.fill();
      }
      c.globalAlpha = 1;
    }
  }

  /** Which lines should show now: the hovered part's, or else every block of the section in view. */
  private wanted(d: RailData) {
    if (d.hover) return d.spots.filter((s) => s.el === d.hover);
    return d.spots.filter((s) => {
      if (!s.whole) return false;
      // The block being written is always connected: its section may not be the one in view yet.
      if (s.el.classList.contains("writing")) return true;
      return !d.section || s.section === d.section;
    });
  }

  private keyOf = (s: Spot) => `${s.block}|${s.whole ? "" : s.el.dataset.s}|${s.start}`;

  /** Bring the springs up to date with what should show, and keep animating while anything moves. */
  private aim(d: RailData, at: (ms: number) => number) {
    const now = performance.now() / 1000;
    const want = new Set<string>();
    const perEl = new Map<HTMLElement, number>();
    for (const s of this.wanted(d)) {
      const k = this.keyOf(s);
      want.add(k);
      const n = perEl.get(s.el) ?? 0;
      perEl.set(s.el, n + 1);
      const line = this.lines.get(k);
      if (line) {
        line.spot = s;
        if (!line.wanted) (line.wanted = true), line.alpha.set(1), line.draw.set(1);
      } else {
        this.lines.set(k, { spot: s, alpha: new Spring(0, 1, "control"), draw: new Spring(0, 1, "layout"), from: now + n * 0.07, wanted: true });
      }
    }
    for (const [k, line] of this.lines) {
      if (want.has(k)) continue;
      if (line.wanted) (line.wanted = false), line.alpha.set(0);
    }
    if (this.dragging === null) this.handle.set(at(d.now), d.live);
    const el = d.hover && d.hover.closest(".blk") ? d.hover : null;
    if (el) this.outlined = el;
    this.outline.set(el ? 1 : 0);
  }

  private tick = (t: number) => {
    this.ticking = 0;
    const dt = this.last ? Math.min(0.05, (t - this.last) / 1000) : 1 / 60;
    this.last = t;
    const moving = this.step(t / 1000, dt);
    this.render();
    if (moving) this.ticking = requestAnimationFrame(this.tick);
    else this.last = 0;
  };

  private step(now: number, dt: number): boolean {
    let moving = false;
    for (const [k, line] of this.lines) {
      moving = line.alpha.step(dt) || moving;
      if (now >= line.from) moving = line.draw.step(dt) || moving;
      else moving = true;
      if (!line.wanted && line.alpha.value < 0.01) this.lines.delete(k);
    }
    moving = this.handle.step(dt) || moving;
    return this.outline.step(dt) || moving;
  }

  drawMap() {
    const d = this.data();
    const g = this.geo();
    if (!Number.isFinite(g.s) || !Number.isFinite(g.lift)) return;
    this.mini.style.transform = `translateY(${-g.lift}px)`;
    // The miniature fades at an edge only where more of it is hidden past that edge.
    const box = this.mini.parentElement!;
    box.classList.add("fade");
    box.style.setProperty("--ft", g.lift > 1 ? "22px" : "0px");
    box.style.setProperty("--fb", g.full - g.lift - g.H > 1 ? "22px" : "0px");
    this.aim(d, (ms) => PAD + Math.min(1, ms / Math.max(1, d.duration)) * g.H);
    // Draw now, so the lines never trail the miniature by a frame while scrolling, and go on drawing only
    // while a line or the handle is still moving.
    this.render(g);
    if (!this.ticking && this.step(performance.now() / 1000, 0)) this.ticking = requestAnimationFrame(this.tick);
  }

  private shape(y: number, h: number, x: number): string {
    const key = `${x}|${y.toFixed(1)}|${h.toFixed(1)}`;
    let path = this.shapes.get(key);
    if (!path) {
      if (this.shapes.size > 600) this.shapes.clear();
      this.shapes.set(key, (path = smoothPath(x, y, BAR, h, 8)));
    }
    return path;
  }

  private render(g = this.geo()) {
    const W = this.stage.clientWidth;
    if (!W) return;
    const d = this.data();
    // While the page is being resized the note can briefly have no width.
    if (!Number.isFinite(g.s) || !Number.isFinite(g.lift)) return;
    const X = W - BAR;
    const C = this.colors;
    const at = (ms: number) => PAD + Math.min(1, ms / Math.max(1, d.duration)) * g.H;
    const part = (s: Spot, i: number, min: number, extra: string) =>
      `<path class="hit" data-i="${i}" d="${this.shape(at(s.start), Math.max(min, at(s.end) - at(s.start) - 1.5), X)}" fill="${C[s.kind]}" ${extra}/>`;
    const index = new Map(d.spots.map((s, i) => [s, i]));
    const shown = new Set([...this.lines.values()].filter((l) => l.wanted).map((l) => l.spot));

    // A wide, unseen strip makes the bar easy to grab; the visible bar stays slim.
    let base = `<rect class="hit grab" data-bar x="${X - 10}" y="0" width="${BAR + 20}" height="${g.H + PAD * 2}" fill="transparent"/>`;
    base += `<path class="hit grab" data-bar d="${capsulePath(X, PAD, BAR, g.H)}" fill="${C.track}"/>`;
    d.spots.forEach((s, i) => (base += s.whole && !shown.has(s) ? part(s, i, 4, 'opacity=".3"') : ""));

    let out = "";
    if (this.outlined && this.outline.value > 0.01 && this.outlined.isConnected) {
      const r = this.outlined.getBoundingClientRect();
      const y = g.y(r.top + scrollY);
      out += `<path d="${smoothPath(g.x(r.left) - 2, y - 2, r.width * g.s + 4, Math.max(6, r.height * g.s + 4), 5)}" fill="none" stroke="${C.ink}" stroke-width="1.6" opacity="${this.outline.value}"/>`;
    }

    for (const line of this.lines.values()) {
      const s = line.spot;
      if (!s.el.isConnected) continue;
      const i = index.get(s) ?? -1;
      const r = s.el.getBoundingClientRect();
      const y0 = g.y(r.top + r.height / 2 + scrollY);
      // The block is in a part of the miniature that is scrolled away: a line would point at something else.
      if (!r.height || y0 < PAD - 1 || y0 > PAD + g.H + 1) continue;
      const y1 = (at(s.start) + at(s.end)) / 2;
      const [a, b] = [g.w + 4, X - 4];
      const m = (b - a) / 2;
      const o = Math.max(0, Math.min(1, line.alpha.value));
      const drawn = Math.max(0, Math.min(1, line.draw.value));
      out += `<path d="M${a},${y0} C${a + m},${y0} ${b - m},${y1} ${b},${y1}" pathLength="1" stroke-dasharray="1 1" stroke-dashoffset="${1 - drawn}" fill="none" stroke="${C[s.kind]}" stroke-width="${d.hover ? 3.5 : 2.5}" stroke-linecap="round" opacity="${o}"/>`;
      out += `<circle cx="${a}" cy="${y0}" r="3.5" fill="${C[s.kind]}" opacity="${o}"/>`;
      if (i >= 0) out += part(s, i, 7, `opacity="${0.3 + 0.7 * o * drawn}"`);
    }
    d.questions.forEach((q, i) => (out += `<circle class="hit" data-q="${i}" cx="${X - 12}" cy="${at(q.askedAtMs)}" r="8" fill="${C.ink}" stroke="#fff" stroke-width="2.5"/>`));
    const lh = Math.max(12, Math.min(g.H, innerHeight * g.s));
    const ltop = Math.max(PAD, Math.min(PAD + g.H - lh, g.frameAt(scrollY)));
    const lk = `${ltop.toFixed(2)}:${g.w.toFixed(2)}:${lh.toFixed(2)}`;
    if (lk !== this.lensKey) {
      this.lensKey = lk;
      Object.assign(this.miniLens.style, { width: `${Math.max(12, g.w - 3)}px`, height: `${lh}px`, transform: `translate(1.5px, ${ltop}px)` });
    }

    if (d.live) {
      out += `<path d="${sideCapsulePath(X - 5, at(d.now) - 2, BAR + 10, 4)}" fill="${C.rec}"/>`;
      if (this.handleKey !== "hidden") {
        this.handleKey = "hidden";
        this.railHandle.style.display = "none";
      }
    } else {
      // A liquid-glass capsule lying across the bar, with three grip lines, so it reads as something to drag.
      const hy = Math.max(PAD + HANDLE / 2, Math.min(PAD + g.H - HANDLE / 2, this.handle.value));
      const hw = BAR + 12;
      const hx = X - 6;
      const top = hy - HANDLE / 2;
      const hk = `${hx.toFixed(2)}:${top.toFixed(2)}:${hw}:${HANDLE}`;
      this.railHandle.classList.toggle("dragging", this.dragging !== null);
      if (hk !== this.handleKey) {
        this.handleKey = hk;
        this.railHandle.style.display = "flex";
        this.railHandle.style.left = `${hx}px`;
        this.railHandle.style.top = `${top}px`;
        this.railHandle.style.width = `${hw}px`;
        this.railHandle.style.height = `${HANDLE}px`;
      }
    }
    if (base !== this.lastBase) this.base.innerHTML = this.lastBase = base;
    if (out !== this.lastLines) this.front.innerHTML = this.lastLines = out;
  }

  private listen() {
    const on = <K extends keyof HTMLElementEventMap>(el: Element, type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      el.addEventListener(type, fn as EventListener);
      this.off.push(() => el.removeEventListener(type, fn as EventListener));
    };
    const pick = (e: Event) => {
      const t = e.target as Element;
      const spot = t.closest<SVGElement>("[data-i]")?.dataset.i;
      const q = t.closest<SVGElement>("[data-q]")?.dataset.q;
      const d = this.data();
      return { spot: spot ? d.spots[+spot] : undefined, q: q ? d.questions[+q] : undefined, bar: t.closest("[data-bar]") };
    };
    const timeAt = (e: MouseEvent) =>
      Math.max(0, Math.min(1, (e.clientY - this.map.getBoundingClientRect().top - PAD) / this.geo().H)) * this.data().duration;

    const beside = (e: MouseEvent) => {
      // Clear of the handle, which is a little wider than the bar.
      const r = this.map.getBoundingClientRect();
      return { right: r.right - BAR - 12, y: Math.max(r.top + 15, Math.min(r.bottom - 15, e.clientY)) };
    };
    on(this.stage, "mousemove", (e) => {
      if (this.dragging !== null) return;
      const { spot, q, bar } = pick(e);
      if (spot) this.act.tip(beside(e), `${fmt(spot.start)} · ${T.about[spot.kind as SourceKind](spot.topic)}`, this.colors[spot.kind]);
      else if (q) this.act.tip(beside(e), q.question);
      else this.act.tip(bar ? beside(e) : null, fmt(timeAt(e)));
    });
    // The svg is redrawn every frame, so it cannot tell when the pointer leaves. Watch the whole page
    // instead: once the pointer is off the bar, the label waits a moment, then goes.
    let away = 0;
    const off = () => {
      clearTimeout(away);
      away = window.setTimeout(() => this.dragging === null && this.act.tip(null), 350);
    };
    const watch = (e: PointerEvent) => {
      const over = (e.target as Element).closest?.("#stage .hit");
      if (over) clearTimeout(away);
      else off();
    };
    addEventListener("pointermove", watch, { passive: true });
    addEventListener("scroll", off, { passive: true });
    this.off.push(() => (removeEventListener("pointermove", watch), removeEventListener("scroll", off), clearTimeout(away)));

    // The talk bar: click to play a part, or hold and drag the handle (or anywhere on the bar) to scrub.
    // The svg is redrawn every frame, so the drag is held by the column, which stays.
    let press: { y: number; spot?: Spot; q?: LiveQuestion; moved: boolean } | null = null;
    let seekRaf = 0;
    let seekMs = 0;
    const flushSeek = () => {
      seekRaf = 0;
      this.act.seek(seekMs);
    };
    on(this.stage, "pointerdown", (e) => {
      if (e.button !== 0 || this.data().live) return;
      const { spot, q, bar } = pick(e);
      if (!spot && !q && !bar) return;
      press = { y: e.clientY, spot, q, moved: false };
      this.stage.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    on(this.stage, "pointermove", (e) => {
      if (!press) return;
      if (!press.moved && Math.abs(e.clientY - press.y) < 3) return;
      if (!press.moved) (press.moved = true), document.body.classList.add("scrubbing");
      const ms = timeAt(e);
      this.dragging = ms;
      this.handle.set(PAD + (ms / Math.max(1, this.data().duration)) * this.geo().H, true);
      // Coalesce React/DOM seeking to one update per frame while the handle moves.
      seekMs = ms;
      if (!seekRaf) seekRaf = requestAnimationFrame(flushSeek);
      this.act.tip(beside(e), fmt(ms));
      this.drawMap();
    });
    const release = (e: PointerEvent) => {
      if (!press) return;
      const p = press;
      press = null;
      if (seekRaf) (cancelAnimationFrame(seekRaf), (seekRaf = 0));
      document.body.classList.remove("scrubbing");
      if (p.moved) {
        const ms = this.dragging ?? timeAt(e);
        this.dragging = null;
        this.act.tip(null);
        this.act.seek(ms);
        // No scrollIntoView here: the reader is scrubbing, not asking to jump to a block.
        this.act.play(ms);
      } else if (p.spot) this.act.play(p.spot.start, p.spot);
      else if (p.q) this.act.ask();
      else this.act.play(timeAt(e), spotAt(this.data().spots, timeAt(e)));
      this.drawMap();
    };
    on(this.stage, "pointerup", release);
    on(this.stage, "pointercancel", release);

    // The miniature: hold the frame and it stays under the pointer, wherever the page and the miniature go
    // meanwhile. A press beside the frame brings that part of the note into view; dragging on from there
    // takes the frame by its middle.
    let grab: { from: number; hold: number | null } | null = null;
    let glide: { stop: () => void } | null = null;
    const inColumn = (e: PointerEvent) => e.clientY - this.stage.getBoundingClientRect().top;
    on(this.mini, "pointerdown", (e) => {
      if (e.button !== 0) return;
      glide?.stop();
      const g = this.geo();
      const y = inColumn(e);
      const lh = Math.max(12, innerHeight * g.s);
      const hold = y - g.frameAt(scrollY);
      const inside = hold >= 0 && hold <= lh;
      grab = { from: e.clientY, hold: inside ? hold : null };
      this.mini.setPointerCapture(e.pointerId);
      e.preventDefault();
      if (inside) return;
      const target = Math.max(0, Math.min(g.most, g.top + (y - PAD + g.lift) / g.s - innerHeight / 2));
      glide = animate(scrollY, target, { ...spring("navigation"), onUpdate: (v) => scrollTo({ top: v, behavior: "instant" }) });
    });
    on(this.mini, "pointermove", (e) => {
      if (!grab || (grab.hold === null && Math.abs(e.clientY - grab.from) < 3)) return;
      glide?.stop();
      const g = this.geo();
      grab.hold ??= Math.max(12, innerHeight * g.s) / 2;
      document.body.classList.add("scrubbing");
      // Worked out from where the pointer is, not from how far it moved: nothing can add up, even when the
      // note grows during the drag.
      scrollTo({ top: g.scrollFor(inColumn(e) - grab.hold), behavior: "instant" });
      this.drawMap();
    });
    const letGo = () => {
      if (grab) document.body.classList.remove("scrubbing");
      grab = null;
    };
    on(this.mini, "pointerup", letGo);
    on(this.mini, "pointercancel", letGo);

    let from: number | null = null;
    on(this.grip, "pointerdown", (e) => {
      from = e.clientX - this.geo().w;
      this.grip.setPointerCapture(e.pointerId);
    });
    on(this.grip, "pointermove", (e) => {
      if (from === null) return;
      this.width = Math.max(84, Math.min(this.stage.clientWidth - 84, e.clientX - from));
      this.refresh();
    });
    on(this.grip, "pointerup", () => {
      from = null;
      saved.set("railWidth", this.width);
    });
  }
}
