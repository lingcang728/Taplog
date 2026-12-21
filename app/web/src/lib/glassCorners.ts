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
 * The capsule end is an anisotropic superellipse fitted to the token curve (CAP_N = 2.4, CAP_RX = 2 * a;
 * max field error about 3.5% of the short half-height) and evaluated in the same closed-form pass as the
 * regular superellipse. Do not turn it back into a per-point capsule loop or a second distance function:
 * ANGLE's Direct3D 11 shader compiler (Chrome/Edge on Windows) takes minutes and gigabytes on that,
 * freezing every Windows browser, while this single closed-form function links in seconds. The engine polls
 * the link asynchronously when KHR_parallel_shader_compile exists (see engine.ts), so even that wait never
 * blocks the page; macOS (Metal) and Android/iOS (Metal/GLES) compile it quickly.
 */

const ORIGINAL = `float roundRect(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}`;

function glsl(): string {
  const f = (x: number) => x.toFixed(5);
  return `// Continuous-curvature corners (app/web/src/lib/glassCorners.ts), in place of quarter circles.
const float CORNER_N = ${f(cornerN())};
const float CAP_N = 2.40000;
const float CAP_RX = ${f(2 * CAPSULE.a)};
float roundRect(vec2 p, vec2 b, float r) {
  float s = min(b.x, b.y);
  float circle = (1.0 - step(0.02 * s, abs(b.x - b.y))) * step(0.9 * s, r);
  float cap = step(0.9 * s, r) * step(0.02 * s, abs(b.x - b.y));
  float n = mix(mix(CORNER_N, 2.0, circle), CAP_N, cap);
  vec2 capR = b.x >= b.y ? vec2(min(CAP_RX * s, b.x), s) : vec2(s, min(CAP_RX * s, b.y));
  vec2 rr = mix(vec2(r), capR, cap);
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
