import { animate } from "motion";
import { usePresence } from "motion/react";
import { type CSSProperties, type ReactNode, type Ref, useImperativeHandle, useLayoutEffect, useRef } from "react";
import { POP, POP_BACK, reduced, spring, STAGGER } from "../lib/motion";
import { cornerK } from "../lib/tokens";
import type { GlassCardProps } from "../components/liquid-glass/glass-card";
import { Card } from "./Glass";

/** "under": full width from the start, rising out from behind the bar below it and growing taller. */
export type From = "top" | "bottom" | "center" | "under";

/** Tight per-direction backdrop slack so Morph glass cards snapshot the DOM once without over-capturing. */
const MORPH_SLACK: Record<From, { readonly x: number; readonly y: number }> = {
  top: { x: 200, y: 32 },
  bottom: { x: 100, y: 200 },
  under: { x: 16, y: 360 },
  center: { x: 120, y: 120 },
};

const active = new WeakMap<HTMLElement, { stop(): void }[]>();
function cancelActive(box: HTMLElement) {
  active.get(box)?.forEach((a) => a.stop());
  active.set(box, []);
}
function track<T extends { stop(): void }>(box: HTMLElement, anim: T): T {
  const list = active.get(box) ?? [];
  list.push(anim);
  active.set(box, list);
  return anim;
}

/**
 * How panels arrive: a small capsule fades in and rises from where the panel belongs, then grows into the
 * panel, overshooting a little as a spring does, and the lines inside come in one after another. Leaving runs
 * back into the capsule. Springs are the team player's pop-out springs (see POP in lib/motion).
 *
 * `box` is the panel, `inner` holds its content at the final width so nothing reflows while the box grows.
 */
export function morphIn(box: HTMLElement, inner: HTMLElement, from: From = "top", center = false) {
  cancelActive(box);
  inner.style.removeProperty("opacity");
  inner.style.removeProperty("width");
  for (const k of ["width", "height", "overflow", "border-radius", "corner-shape", "--r", "margin-left", "margin-right"]) box.style.removeProperty(k);
  if (reduced()) return void track(box, animate(box, { opacity: [0, 1] }, spring("microInteraction")));
  const W = box.offsetWidth;
  const H = box.offsetHeight;
  const cs = getComputedStyle(box);
  const R = parseFloat(cs.borderTopLeftRadius) || 0;
  const K = cornerK();
  const h0 = Math.min(H, 44);
  const w0 = from === "under" ? W : Math.min(W, Math.max(h0 * 2.6, W * 0.42));
  const items = lines(inner);

  // Lock the liquid-glass backing canvas to the final size (plus spring overshoot margin) for the
  // duration of the morph so the DOM is snapshotted once and GPU textures are never reallocated per frame.
  box.dataset.glassLock = `${Math.ceil(W * 1.08)},${Math.ceil(H * 1.08)}`;

  inner.style.width = `${inner.offsetWidth}px`;
  Object.assign(box.style, { overflow: "hidden", opacity: "0" });
  if (center) Object.assign(box.style, { marginLeft: "auto", marginRight: "auto" });
  items.forEach((x) => Object.assign(x.style, { opacity: "0", transform: "translateY(8px)" }));

  const shape = (p: number) => {
    const q = Math.max(0, Math.min(1, p));
    const rad = h0 / 2 + (R - h0 / 2) * q;
    box.style.width = `${w0 + (W - w0) * p}px`;
    box.style.height = `${h0 + (H - h0) * p}px`;
    box.style.borderRadius = `${rad}px`;
    box.style.setProperty("--r", `${rad}px`);
    // From a true capsule (round ends) to the page's continuous-corner token.
    box.style.setProperty("corner-shape", `superellipse(${1 + (K - 1) * q})`);
    box.dispatchEvent(new Event("glass-measure"));
  };
  shape(0);
  const rise = from === "under" ? h0 + 8 : from === "bottom" ? 10 : from === "top" ? -8 : 10;
  track(box, animate(box, { opacity: [0, 1], y: [rise, 0] }, from === "under" ? spring(POP) : spring("control")));
  const grow = animate(0, 1, { ...spring(POP, 0.05), onUpdate: shape });
  track(box, grow);
  grow.finished.then(() => {
    if (!box.isConnected || !active.get(box)?.includes(grow)) return;
    delete box.dataset.glassLock;
    for (const k of ["width", "height", "overflow", "border-radius", "corner-shape", "--r", "margin-left", "margin-right"]) box.style.removeProperty(k);
    inner.style.removeProperty("width");
    box.dispatchEvent(new Event("glass-measure"));
  });
  items.forEach((x, i) => {
    const a = animate(x, { opacity: 1, y: [8, 0] }, spring(POP, 0.12 + Math.min(i, 10) * STAGGER));
    track(box, a);
    a.finished.then(() => x.style.removeProperty("transform"));
  });
}

/** The reverse of morphIn. Resolves once the panel is gone from view. */
export async function morphOut(box: HTMLElement, inner: HTMLElement, center = false, from: From = "top") {
  cancelActive(box);
  if (reduced()) return void (await track(box, animate(box, { opacity: 0 }, spring("microInteraction"))).finished);
  const W = box.offsetWidth;
  const H = box.offsetHeight;
  const R = parseFloat(getComputedStyle(box).borderTopLeftRadius) || 0;
  const K = cornerK();
  const h0 = Math.min(H, 44);
  const w0 = from === "under" ? W : Math.min(W, Math.max(h0 * 2.6, W * 0.42));
  box.dataset.glassLock = `${Math.ceil(W * 1.08)},${Math.ceil(H * 1.08)}`;
  inner.style.width = `${inner.offsetWidth}px`;
  if (from === "under") track(box, animate(box, { y: h0 + 8 }, spring(POP_BACK, 0.06)));
  box.style.overflow = "hidden";
  if (center) Object.assign(box.style, { marginLeft: "auto", marginRight: "auto" });
  track(box, animate(inner, { opacity: 0 }, spring("microInteraction")));
  track(box, animate(box, { opacity: 0 }, spring("microInteraction", 0.1)));
  await new Promise<void>((done) => {
    const shrink = animate(1, 0, {
      ...spring(POP_BACK),
      onUpdate: (p) => {
        if (p < 0.04) done();
        const q = Math.max(0, Math.min(1, p));
        const rad = h0 / 2 + (R - h0 / 2) * q;
        box.style.width = `${w0 + (W - w0) * p}px`;
        box.style.height = `${h0 + (H - h0) * p}px`;
        box.style.borderRadius = `${rad}px`;
        box.style.setProperty("--r", `${rad}px`);
        box.style.setProperty("corner-shape", `superellipse(${1 + (K - 1) * q})`);
        box.dispatchEvent(new Event("glass-measure"));
      },
    });
    track(box, shrink);
    shrink.finished.then(() => done());
  });
}

/** The lines that come in one by one. A long list comes in as one piece. */
function lines(inner: HTMLElement): HTMLElement[] {
  const kids = [...inner.children] as HTMLElement[];
  return kids.length > 14 ? [inner] : kids;
}

/** A panel that arrives and leaves with morphIn / morphOut. Put it straight inside an AnimatePresence. */
export function Morph({
  className,
  id,
  style,
  from = "top",
  center = false,
  boxRef,
  innerRef,
  role,
  onContextMenu,
  glass,
  children,
}: {
  className?: string;
  id?: string;
  style?: CSSProperties;
  from?: From;
  center?: boolean;
  boxRef?: Ref<HTMLDivElement | null>;
  innerRef?: Ref<HTMLDivElement | null>;
  role?: string;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Make the panel a Liquid Glass UI card with these props. */
  glass?: Omit<GlassCardProps, "children" | "className" | "style">;
  children: ReactNode;
}) {
  const [present, done] = usePresence();
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  // The elements never change while the panel is mounted: hand them over once, not on every render.
  useImperativeHandle(boxRef, () => box.current!, []);
  useImperativeHandle(innerRef, () => inner.current!, []);
  useLayoutEffect(() => {
    if (present) morphIn(box.current!, inner.current!, from, center);
    else morphOut(box.current!, inner.current!, center, from).then(() => done?.());
  }, [present]);
  const content = (
    <div ref={inner} className="morph-in">
      {children}
    </div>
  );
  if (glass)
    return (
      <Card slack={MORPH_SLACK[from]} {...glass} ref={box} id={id} className={className} style={style} role={role} onContextMenu={onContextMenu}>
        {content}
      </Card>
    );
  return (
    <div ref={box} id={id} className={className} style={style} role={role} onContextMenu={onContextMenu}>
      {content}
    </div>
  );
}
