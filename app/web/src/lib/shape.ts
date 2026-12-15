/**
 * Corners whose curvature grows smoothly from the straight edge (superellipse), instead of a quarter
 * circle. CSS uses `corner-shape` for this; here is the same curve for SVG and canvas.
 */
const N = 2 ** 2; // the same curve as corner-shape: squircle in styles.css
const STEPS = 7;
const CURVE = Array.from({ length: STEPS + 1 }, (_, i) => {
  const a = ((i / STEPS) * Math.PI) / 2;
  return [Math.sin(a) ** (2 / N), Math.cos(a) ** (2 / N)];
});

export function smoothPath(x: number, y: number, w: number, h: number, rx: number, ry = rx): string {
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  const corner = (cx: number, cy: number, sx: number, sy: number, back: boolean) =>
    (back ? [...CURVE].reverse() : CURVE).map(([u, v]) => `${(cx + sx * rx * u).toFixed(2)},${(cy + sy * ry * v).toFixed(2)}`);
  return `M${[
    ...corner(x + w - rx, y + ry, 1, -1, false),
    ...corner(x + w - rx, y + h - ry, 1, 1, true),
    ...corner(x + rx, y + h - ry, -1, 1, false),
    ...corner(x + rx, y + ry, -1, -1, true),
  ].join("L")}Z`;
}

/** An upright capsule: half circles that ease into the straight sides. Same numbers as in styles.css. */
export function capsulePath(x: number, y: number, w: number, h: number): string {
  const p = (along: number, across: number, down: boolean, right: boolean) =>
    `${(x + (right ? w * (1 - across) : w * across)).toFixed(2)},${(down ? y + h - w * along : y + w * along).toFixed(2)}`;
  const [a, b, c, d, e, r] = [0.69, 0.5593, 0.4096, 0.28, 0.0604, 0.485 * w];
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
