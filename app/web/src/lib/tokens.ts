/**
 * Runtime access to the single-source-of-truth geometry tokens in `tokens.css`.
 * Every JS/TS module (SVG paths, canvas miniatures, Morph animations, zoom handovers,
 * note sanitizers) reads `--corner-k` and radius tokens from `:root` so changing
 * one token in `tokens.css` updates CSS, SVG, Canvas and animations in lockstep.
 */

const FALLBACK_K = 1.4;

function rootStyle(): CSSStyleDeclaration | null {
  return typeof document !== "undefined" ? getComputedStyle(document.documentElement) : null;
}

/** Reads a numeric CSS custom property from `:root` (e.g. `--corner-k`). */
export function cssNumber(name: string, fallback: number): number {
  const raw = rootStyle()?.getPropertyValue(name).trim();
  const n = raw ? parseFloat(raw) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Reads a pixel length CSS custom property from `:root` (e.g. `--r-thumb`). */
export function cssPx(name: string, fallback: number): number {
  if (typeof document === "undefined") return fallback;
  const raw = rootStyle()?.getPropertyValue(name).trim();
  if (!raw) return fallback;
  const direct = parseFloat(raw);
  if (/^-?[\d.]+px$/i.test(raw) && Number.isFinite(direct)) return direct;
  // Resolve calc() / nested var() expressions accurately through layout.
  const probe = document.createElement("div");
  probe.style.cssText = `position:fixed;visibility:hidden;pointer-events:none;width:var(${name});`;
  document.documentElement.appendChild(probe);
  const px = parseFloat(getComputedStyle(probe).width);
  probe.remove();
  return Number.isFinite(px) ? px : fallback;
}

/** Continuous-curvature superellipse parameter K (`corner-shape: superellipse(K)`). */
export function cornerK(): number {
  return cssNumber("--corner-k", FALLBACK_K);
}

/** Superellipse exponent n = 2^K in |x|^n + |y|^n = 1. */
export function cornerN(): number {
  return 2 ** cornerK();
}

/** 45° cut-in fraction d(K) = 1 - 2^(-1/n). */
export function cornerCutIn(): number {
  return 1 - 2 ** (-1 / cornerN());
}

/** Concentric/parallel-offset multiplier c(K) = (1 - 2^(-1/2)) / d(K). */
export function cornerInset(): number {
  return (1 - Math.SQRT1_2) / cornerCutIn();
}

/** Equivalent circular radius that matches the 45° corner depth of a superellipse(K) radius R. */
export function equivRoundRadius(r: number): number {
  return r / cornerInset();
}

/** Continuous capsule geometry constants matching `tokens.css`. */
export const CAPSULE = {
  a: 0.69,
  b: 0.5593,
  c: 0.4096,
  d: 0.28,
  e: 0.0604,
  r: 0.485,
} as const;
