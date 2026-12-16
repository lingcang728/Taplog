import { CAPSULE, cornerN } from "./tokens";

/**
 * Our continuous-curvature corners for Liquid Glass UI's shader.
 *
 * The library draws every piece of glass (its body, the bend, the rim light, the drop shadow, two glasses
 * melting into one) from a single distance function, `roundRect`, which has quarter-circle corners. This
 * swaps that one function for ours and leaves the rest of the shader as it is:
 *  - a capsule (corner radius = half the short side) follows the capsule curve of `tokens.css` (--cap-*),
 *    the same as `capsulePath` in shape.ts and the `clip-path: shape(...)` capsules in styles.css;
 *  - any other rounded box gets superellipse corners with n = 2^--corner-k, as `corner-shape: var(--corner)`;
 *  - a true circle stays a circle.
 */

/** One quarter of the capsule's end, (in from the end, in from the side) in units of the short side. */
function capsuleQuarter(): [number, number][] {
  const { a, b, c, d, e, r } = CAPSULE;
  const pts: [number, number][] = [];
  // The cubic from the straight side into the arc.
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const m = 1 - t;
    const u = m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d;
    const v = t * t * t * e; // the first three control points lie on the side (v = 0)
    pts.push([u, v]);
  }
  // The arc from there to the tip of the end, on the middle line.
  const cx = d + Math.sqrt(r * r - (0.5 - e) ** 2);
  const from = Math.atan2(e - 0.5, d - cx);
  for (let i = 1; i <= 8; i++) {
    const ang = from + ((-Math.PI - from) * i) / 8;
    pts.push([cx + r * Math.cos(ang), 0.5 + r * Math.sin(ang)]);
  }
  pts[pts.length - 1] = [Math.max(0, pts[pts.length - 1][0]), 0.5];
  return pts;
}

const ORIGINAL = `float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

function glsl(): string {
  const cap = capsuleQuarter();
  const f = (x: number) => x.toFixed(5);
  return `// Continuous-curvature corners (app/web/src/lib/glassCorners.ts), in place of quarter circles.
const float CORNER_N = ${f(cornerN())};
const float CAP_A = ${f(CAPSULE.a)};
const int CAP_COUNT = ${cap.length};
const vec2 CAP[${cap.length}] = vec2[${cap.length}](${cap.map(([u, v]) => `vec2(${f(u)}, ${f(v)})`).join(", ")});
float circleRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 ab = b - a;
  return length(p - a - ab * clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0));
}
// A lying capsule (b.x > b.y): the end's curve as a polyline of the exact curve, signed by which side of it p is.
float capsuleRect(vec2 p, vec2 b) {
  float h = 2.0 * b.y;
  vec2 q = abs(p);
  vec2 w = vec2(b.x - q.x, b.y - q.y);
  float side = CAP_A * h;
  float d = segDist(w, vec2(side, 0.0), vec2(b.x + h, 0.0));
  float edge = 0.0;
  for (int i = 0; i < CAP_COUNT - 1; i++) {
    vec2 a0 = CAP[i] * h;
    vec2 a1 = CAP[i + 1] * h;
    d = min(d, segDist(w, a0, a1));
    if (w.x <= a0.x && w.x >= a1.x) edge = mix(a0.y, a1.y, (a0.x - w.x) / max(a0.x - a1.x, 1e-6));
  }
  bool inside = w.x >= side ? w.y > 0.0 : (w.x >= 0.0 && w.y > edge);
  return inside ? -d : d;
}
// Superellipse corners |x|^n + |y|^n = r^n, the distance taken along the field's gradient.
float superRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  if (r > 1e-4 && q.x > 0.0 && q.y > 0.0) {
    vec2 t = q / r;
    float k = pow(pow(t.x, CORNER_N) + pow(t.y, CORNER_N), 1.0 / CORNER_N);
    vec2 g = pow(t / max(k, 1e-6), vec2(CORNER_N - 1.0));
    return r * (k - 1.0) / max(length(g), 1e-3);
  }
  return max(q.x, q.y) - r;
}
float roundRect(vec2 p, vec2 b, float r) {
  float s = min(b.x, b.y);
  if (r >= 0.9 * s) {
    if (abs(b.x - b.y) < 0.02 * s) return circleRect(p, b, r);
    return b.x > b.y ? capsuleRect(p, b) : capsuleRect(p.yx, b.yx);
  }
  return superRect(p, b, r);
}`;
}

/** The library's fragment shader with our corners. Fails loudly if a library update changed the function. */
export function withAppCorners(fragment: string): string {
  if (!fragment.includes(ORIGINAL)) throw new Error("liquid-glass: roundRect changed upstream, update lib/glassCorners.ts");
  return fragment.replace(ORIGINAL, glsl());
}
