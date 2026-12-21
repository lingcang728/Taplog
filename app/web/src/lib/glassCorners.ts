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
 *
 * The capsule end is the token curve itself, not an approximation of it: a circular tip of radius
 * --cap-r and a G2 shoulder (value, slope and curvature continuous at both ends). The shoulder is the
 * token cubic, re-expressed as a quintic y(x) (fitted to the cubic to about 1e-4 of the capsule height)
 * so it can be evaluated in closed form, with two Newton steps to find the nearest point on it. That
 * keeps the shader free of per-point loops and arrays: ANGLE's Direct3D 11 compiler (Chrome/Edge on
 * Windows) took minutes and gigabytes over the old capsule polyline, freezing every Windows browser,
 * while this closed-form function links in seconds. The engine polls the link asynchronously when
 * KHR_parallel_shader_compile exists (see engine.ts), so even that wait never blocks the page.
 */

const ORIGINAL = `float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

/**
 * The token capsule's cubic shoulder, as a quintic y(s) over s = (x - d) / (a - d) in 0..1.
 * Both curves have the same value, slope and second derivative at s = 0 (the straight side) and
 * s = 1 (the circular tip), which is what keeps the curvature continuous at both joins.
 */
function capsuleShoulder(): number[] {
  const { a, b, c, d, e } = CAPSULE;
  const span = a - d;
  const y0 = 0.5 - e;
  const y1 = 0.5;
  // The token cubic x(t), y(t) = 0.5 - e t^3, from the straight side (t = 0) to the tip arc (t = 1).
  const dx1 = 3 * (d - c); // x'(1)
  const dy1 = -3 * e; // y'(1)
  const ddx1 = 6 * (d - 2 * c + b); // x''(1)
  const ddy1 = -6 * e; // y''(1)
  const slope = dy1 / dx1;
  const bend = (ddy1 * dx1 - dy1 * ddx1) / dx1 ** 3; // d²y/dx² at t = 1
  const k0 = y0;
  const k1 = span * slope;
  const k2 = (span * span * bend) / 2;
  // At s = 1 the cubic meets the straight side: slope 0 and curvature 0.
  const A = y1 - k0 - k1 - k2;
  const B = -k1 - 2 * k2;
  const C = -2 * k2;
  const k5 = (C + 12 * A - 6 * B) / 2;
  const k4 = B - 3 * A - 2 * k5;
  const k3 = A - k4 - k5;
  return [k0, k1, k2, k3, k4, k5];
}

function glsl(): string {
  const f = (x: number) => x.toFixed(5);
  const { a, d, e, r } = CAPSULE;
  const cx = d + Math.sqrt(r * r - (0.5 - e) ** 2); // the tip circle's centre, in from the end
  const ey = 0.5 - e; // the shoulder's height above the middle line
  const span = a - d;
  const cosHalf = (cx - d) / r; // cos of the angle the circular tip spans
  const k = capsuleShoulder();
  return `// Continuous-curvature corners (app/web/src/lib/glassCorners.ts), in place of quarter circles.
const float CORNER_N = ${f(cornerN())};
// Capsule tokens (units of the capsule's height h = 2 * short half-size):
// circular tip radius CAP_R, centred CAP_CX in from the end; the G2 shoulder runs from CAP_D
// to CAP_A, from height CAP_EY above the middle line up to the straight side at 0.5.
const float CAP_A = ${f(a)};
const float CAP_D = ${f(d)};
const float CAP_R = ${f(r)};
const float CAP_CX = ${f(cx)};
const float CAP_EY = ${f(ey)};
const float CAP_H = ${f(span)};
const float CAP_COS = ${f(cosHalf)};
const float CAP_K0 = ${f(k[0])};
const float CAP_K1 = ${f(k[1])};
const float CAP_K2 = ${f(k[2])};
const float CAP_K3 = ${f(k[3])};
const float CAP_K4 = ${f(k[4])};
const float CAP_K5 = ${f(k[5])};
// A capsule: the token curve's circular tip, G2 shoulder and straight side as one signed distance.
float capsuleRect(vec2 p, vec2 b) {
  vec2 q = abs(p);
  if (b.x < b.y) { q = q.yx; b = b.yx; }
  float h = 2.0 * b.y;
  float x = (b.x - q.x) / h; // in from the nearest end
  float y = q.y / h; // from the middle line
  // Inside: the union of the tip circle, the straight band and the shoulder (the sign of the
  // minimum is exact; the distances themselves are rebuilt below from the real boundary pieces).
  float tipS = length(vec2(x - CAP_CX, y)) - CAP_R;
  vec2 w = vec2(CAP_A - x, y - 0.5);
  float midS = length(max(w, 0.0)) + min(max(w.x, w.y), 0.0);
  float ss = clamp((x - CAP_D) / CAP_H, 0.0, 1.0);
  float gs = ((((CAP_K5 * ss + CAP_K4) * ss + CAP_K3) * ss + CAP_K2) * ss + CAP_K1) * ss + CAP_K0;
  float gps = (((5.0 * CAP_K5 * ss + 4.0 * CAP_K4) * ss + 3.0 * CAP_K3) * ss + 2.0 * CAP_K2) * ss + CAP_K1;
  float shS = max(max(CAP_D - x, x - CAP_A), (y - gs) / sqrt(1.0 + gps * gps));
  bool inside = min(tipS, min(midS, shS)) < 0.0;
  // Unsigned distance to the boundary: the circular tip, the shoulder and the straight top.
  float dx = x - CAP_CX;
  float len = length(vec2(dx, y));
  float arc = (-dx >= CAP_COS * len) ? abs(len - CAP_R) : length(vec2(x - CAP_D, y - CAP_EY));
  float t = clamp((x - CAP_D) / CAP_H, 0.0, 1.0);
  for (int i = 0; i < 2; i++) {
    float g = ((((CAP_K5 * t + CAP_K4) * t + CAP_K3) * t + CAP_K2) * t + CAP_K1) * t + CAP_K0;
    float gp = (((5.0 * CAP_K5 * t + 4.0 * CAP_K4) * t + 3.0 * CAP_K3) * t + 2.0 * CAP_K2) * t + CAP_K1;
    float gpp = ((20.0 * CAP_K5 * t + 12.0 * CAP_K4) * t + 6.0 * CAP_K3) * t + 2.0 * CAP_K2;
    float fx = CAP_D + CAP_H * t - x;
    float fy = g - y;
    float fp = fx * CAP_H + fy * gp;
    float fpp = CAP_H * CAP_H + gp * gp + fy * gpp;
    t = clamp(t - fp / max(fpp, 1e-6), 0.0, 1.0);
  }
  float gy = ((((CAP_K5 * t + CAP_K4) * t + CAP_K3) * t + CAP_K2) * t + CAP_K1) * t + CAP_K0;
  float shoulder = length(vec2(CAP_D + CAP_H * t - x, gy - y));
  float top = length(vec2(max(CAP_A - x, 0.0), y - 0.5));
  float d = min(arc, min(shoulder, top));
  return (inside ? -d : d) * h;
}
float roundRect(vec2 p, vec2 b, float r) {
  float s = min(b.x, b.y);
  if (r >= 0.9 * s && abs(b.x - b.y) >= 0.02 * s) return capsuleRect(p, b);
  float circle = (1.0 - step(0.02 * s, abs(b.x - b.y))) * step(0.9 * s, r);
  float n = mix(CORNER_N, 2.0, circle);
  vec2 rr = vec2(r);
  vec2 q = abs(p) - b + rr;
  if (min(rr.x, rr.y) > 1e-4 && q.x > 0.0 && q.y > 0.0) {
    vec2 ir = 1.0 / rr;
    vec2 t = q * ir;
    float k = pow(pow(t.x, n) + pow(t.y, n), 1.0 / n);
    vec2 g = pow(t / max(k, 1e-6), vec2(n - 1.0)) * ir;
    return (k - 1.0) / max(length(g), 1e-9);
  }
  return max(q.x - rr.x, q.y - rr.y);
}`;
}

/** The library's fragment shader with our corners. Fails loudly if a library update changed the function. */
export function withAppCorners(fragment: string): string {
  if (!fragment.includes(ORIGINAL)) throw new Error("liquid-glass: roundRect changed upstream, update lib/glassCorners.ts");
  return fragment.replace(ORIGINAL, glsl());
}
