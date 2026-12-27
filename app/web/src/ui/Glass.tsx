import { motion } from "motion/react";
import { type ReactNode, type Ref, useLayoutEffect, useRef, useState } from "react";
import { GlassCard, type GlassCardProps } from "../components/liquid-glass/glass-card";
import { GLOW, GLOW_SMALL, LIGHT, SPRINGS } from "../components/liquid-glass/engine";
import { GlassLayer, HOST_SCALE, type GlassOptics } from "../components/liquid-glass/glass-layer";
import { cssNumber } from "../lib/tokens";

/*
 * Glass comes from Liquid Glass UI (components/liquid-glass, copied verbatim; its shader draws our
 * continuous corners, see lib/glassCorners.ts). Only the choices below are ours, with their values in
 * tokens.css:
 *  - buttons: <Glass /> first inside the button, and `data-glass-host=""` on the button;
 *  - menus and panels: GlassCard (Morph's `glass` prop, or MotionCard);
 *  - the dark bottom bar and the transcript card: darkGlass().
 */

const tintedCache = new Map<string, { material: "tinted"; optics: GlassOptics }>();
const clearCache = new Map<string, { material: "clear"; tint: number; optics: GlassOptics }>();

/** Coloured glass (buttons): the library's tinted glass with lighter inner shading and shadow at rest. */
export function tintedGlass(): { material: "tinted"; optics: GlassOptics } {
  const inner = cssNumber("--glass-inner", 0.12);
  const shadow = cssNumber("--glass-shadow", 0.22);
  const key = `${inner}|${shadow}`;
  let hit = tintedCache.get(key);
  if (!hit) tintedCache.set(key, (hit = { material: "tinted", optics: { inner, shadow } }));
  return hit;
}

/** Clear glass for a button with no fill (or a white/neutral light fill): stays crisp white with airy shadow. */
export function clearGlass(tint?: number, white = false, mirror?: number): { material: "clear"; tint: number; optics: GlassOptics } {
  const t = tint ?? cssNumber(white ? "--glass-white-cover" : "--glass-clear-cover", white ? 0.78 : 0.24);
  const inner = cssNumber(white ? "--glass-white-inner" : "--glass-inner", 0.04);
  const shadow = cssNumber(white ? "--glass-white-shadow" : "--glass-clear-shadow", 0.08);
  const key = `${t}|${white ? 1 : 0}|${mirror ?? ""}|${inner}|${shadow}`;
  let hit = clearCache.get(key);
  if (!hit) {
    clearCache.set(
      key,
      (hit = {
        material: "clear",
        tint: t,
        optics: {
          tintColor: "#FFFFFF",
          inner,
          shadow,
          borderColor: "#14212B",
          borderAlpha: white ? 0.08 : 0.1,
          borderWidth: 1,
          ...(mirror !== undefined ? { mirror } : {}),
        },
      }),
    );
  }
  return hit;
}

/**
 * The feel of a press: scales the library's press light, its swell and its pace by the factors in
 * tokens.css. The engine reads these on every frame. Call once, after the stylesheets load (main.tsx).
 */
export function tuneGlass() {
  const light = cssNumber("--glass-press-light", 1);
  const swell = cssNumber("--glass-press-swell", 1);
  const pace = cssNumber("--glass-pace", 1);
  for (const g of [GLOW, GLOW_SMALL]) {
    g.amount *= light;
    for (const k of ["riseSpeed", "fadeSpeed", "spreadSpeed"] as const) g[k] *= pace;
  }
  LIGHT.strength *= light;
  LIGHT.strengthDark *= light;
  LIGHT.rise /= pace;
  LIGHT.fade /= pace;
  HOST_SCALE.press = 1 + (HOST_SCALE.press - 1) * swell;
  HOST_SCALE.hover = 1 + (HOST_SCALE.hover - 1) * swell;
  // Faster, not bouncier: the springs keep their damping.
  const springs = SPRINGS as unknown as Record<"press" | "hoverX" | "hoverY", { omega: number; zeta: number }>;
  for (const k of ["press", "hoverX", "hoverY"] as const) springs[k] = { ...springs[k], omega: springs[k].omega * pace };
}

/** Dark clear glass: the bottom bar (with a touch of frost) and the transcript card (the card's own frost). */
export function darkGlass(cover = "--glass-dark-cover", frost?: string): { tint: number; blur?: number; optics: GlassOptics } {
  const tintColor = getComputedStyle(document.documentElement).getPropertyValue("--glass-dark").trim() || "#14212B";
  return { tint: cssNumber(cover, 0.55), ...(frost ? { blur: cssNumber(frost, 1) } : {}), optics: { tintColor } };
}

const unfilled = (css: string) => css === "transparent" || /^rgba\(.*,\s*0\)$/.test(css);

/** Neutral light/white fills (--soft, #fff, etc.) should stay bright white glass rather than muddy tinted grey. */
const isNeutralLight = (css: string) => {
  const m = css.match(/^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return false;
  const [r, g, b] = [+m[1], +m[2], +m[3]];
  return Math.min(r, g, b) >= 220 && Math.max(r, g, b) - Math.min(r, g, b) <= 18;
};

/**
 * The glass of a button. Put it first inside the button and mark the button `data-glass-host=""`. A button
 * with a coloured fill becomes coloured glass in that colour; one without a colour (transparent, white, or
 * light grey) becomes crisp white clear glass.
 */
export function Glass({ clear, tint, mirror, except }: { clear?: boolean; tint?: number; mirror?: number; except?: string } = {}) {
  const probe = useRef<HTMLSpanElement>(null);
  const [look, setLook] = useState<ReturnType<typeof tintedGlass> | ReturnType<typeof clearGlass> | null>(null);
  useLayoutEffect(() => {
    const host = probe.current?.parentElement;
    if (!host) return;
    const bg = getComputedStyle(host).backgroundColor;
    if (clear || unfilled(bg)) setLook(clearGlass(tint, false, mirror));
    else if (isNeutralLight(bg)) setLook(clearGlass(tint, true, mirror));
    else setLook(tintedGlass());
  }, [clear, tint, mirror]);
  // The library wants its layer as the host's first child: a hidden probe stands there until the fill is read.
  if (!look) return <span ref={probe} hidden />;
  return <GlassLayer {...look} {...(except ? { except } : {})} />;
}

/** GlassCard passes `ref` on to its <div> (React 19); its props just do not say so. */
export const Card = GlassCard as (p: GlassCardProps & { ref?: Ref<HTMLDivElement>; children?: ReactNode }) => ReactNode;
/** A GlassCard that motion can animate (a popover that scales in). */
export const MotionCard = motion.create(Card);
