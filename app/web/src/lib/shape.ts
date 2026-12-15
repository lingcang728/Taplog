import { CAPSULE, cornerN } from "./tokens";

/**
 * Corners whose curvature grows smoothly from the straight edge (superellipse), instead of a quarter
 * circle. CSS uses `corner-shape: var(--corner)` from `tokens.css`; here is the exact same curve
 * for SVG and canvas, reading `--corner-k` dynamically so everything stays in lockstep.
 */
const STEPS = 16;
let cachedN = -1;
let cachedCurve: [number, number][] = [];

function cornerCurve(): [number, number][] {
  const n = cornerN();
  if (n === cachedN) return cachedCurve;
  cachedN = n;
  const p = 2 / n;
  cachedCurve = Array.from({ length: STEPS + 1 }, (_, i) => {
    const a = ((i / STEPS) * Math.PI) / 2;
    return [Math.sin(a) ** p, Math.cos(a) ** p];
  });
  return cachedCurve;
}

export function smoothPath(x: number, y: number, w: number, h: number, rx: number, ry = rx): string {
  rx = Math.max(0, Math.min(rx, w / 2));
  ry = Math.max(0, Math.min(ry, h / 2));
  const curve = cornerCurve();
  const corner = (cx: number, cy: number, sx: number, sy: number, back: boolean) =>
    (back ? [...curve].reverse() : curve).map(([u, v]) => `${(cx + sx * rx * u).toFixed(2)},${(cy + sy * ry * v).toFixed(2)}`);
  return `M${[
    ...corner(x + w - rx, y + ry, 1, -1, false),
    ...corner(x + w - rx, y + h - ry, 1, 1, true),
    ...corner(x + rx, y + h - ry, -1, 1, false),
    ...corner(x + rx, y + ry, -1, -1, true),
  ].join("L")}Z`;
}

/** An upright capsule: half circles that ease into the straight sides. Same constants as `tokens.css`. */
export function capsulePath(x: number, y: number, w: number, h: number): string {
  const p = (along: number, across: number, down: boolean, right: boolean) =>
    `${(x + (right ? w * (1 - across) : w * across)).toFixed(2)},${(down ? y + h - w * along : y + w * along).toFixed(2)}`;
  const { a, b, c, d, e } = CAPSULE;
  const r = CAPSULE.r * w;
  return (
    `M${p(a, 0, false, false)}C${p(b, 0, false, false)} ${p(c, 0, false, false)} ${p(d, e, false, false)}A${r} ${r} 0 0 1 ${p(d, e, false, true)}` +
    `C${p(c, 0, false, true)} ${p(b, 0, false, true)} ${p(a, 0, false, true)}L${p(a, 0, true, true)}C${p(b, 0, true, true)} ${p(c, 0, true, true)} ${p(d, e, true, true)}` +
    `A${r} ${r} 0 0 1 ${p(d, e, true, false)}C${p(c, 0, true, false)} ${p(b, 0, true, false)} ${p(a, 0, true, false)}Z`
  );
}

/** A lying capsule, ends on the left and right: the upright one turned over its diagonal. */
export function sideCapsulePath(x: number, y: number, w: number, h: number): string {
  // Swapping x and y mirrors the shape, so each arc now turns the other way.
  return capsulePath(y, x, h, w)
    .replace(/(-?[\d.]+),(-?[\d.]+)/g, "$2,$1")
    .replace(/ 0 0 1 /g, " 0 0 0 ");
}
