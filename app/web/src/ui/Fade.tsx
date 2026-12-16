import { type RefObject, useEffect, useRef, useState } from "react";
import { cssNumber, cssPx } from "../lib/tokens";

/**
 * Edges that fade where there is more to scroll, so a cut-off line reads as "this goes on" rather than as
 * the end. At the top nothing fades; once scrolled, the top fades too; at the end only the top fades.
 *
 * `edgeFade` is for a box that scrolls by itself: it sets --ft and --fb, which the `.fade` mask in
 * styles.css turns into the fades.
 */
export function edgeFade(el: HTMLElement, size = 28): () => void {
  el.classList.add("fade");
  const update = () => {
    const more = el.scrollHeight - el.clientHeight;
    el.style.setProperty("--ft", el.scrollTop > 1 ? `${size}px` : "0px");
    el.style.setProperty("--fb", more - el.scrollTop > 1 ? `${size}px` : "0px");
  };
  update();
  el.addEventListener("scroll", update, { passive: true });
  const grow = new ResizeObserver(update);
  grow.observe(el);
  const added = new MutationObserver(update);
  added.observe(el, { childList: true, subtree: true });
  return () => {
    el.removeEventListener("scroll", update);
    grow.disconnect();
    added.disconnect();
  };
}

/** edgeFade for a box held in a ref, for as long as `on` is true. */
export function useFade(ref: RefObject<HTMLElement | null>, on = true, size?: number) {
  useEffect(() => {
    if (!on || !ref.current) return;
    return edgeFade(ref.current, size);
  }, [on, ref.current]);
}

/** Six blur steps per edge, as fractions of that edge's largest blur; each step doubles the one before. */
const STEPS = [1 / 32, 1 / 16, 1 / 8, 1 / 4, 1 / 2, 1];

/**
 * A progressive blur toward one edge: the content washes toward the surface colour (`--fade`) from the strip's
 * start, while six layers, each blurring twice as much as the one before, take over band by band. The layers
 * use the filters from EdgeBlurFilters.
 */
export function EdgeBlur({ edge, className = "" }: { edge: "top" | "low"; className?: string }) {
  return (
    <div className={`eblur ${edge} ${className}`} aria-hidden>
      {STEPS.map((_, i) => (
        <i key={i} style={{ backdropFilter: `url(#eblur-${edge}-${i + 1})` }} />
      ))}
    </div>
  );
}

/**
 * The filters behind EdgeBlur, mounted once. A plain CSS blur averages gamma-encoded sRGB values, which lets
 * dark text spread into a grey smudge. These blur in linear light and raise each value to the power
 * `--blur-bright` first, taking the root after, so bright pixels weigh more: the page spreads over the ink
 * and text thins and pales as it softens. Sizes and weight come from tokens.css.
 */
export function EdgeBlurFilters() {
  const [t] = useState(() => ({ low: cssPx("--blur-max", 10), top: cssPx("--blur-max-top", 5), p: cssNumber("--blur-bright", 2) }));
  // Colours here are un-premultiplied, so at the strip's edge, where the blur reaches past the window and
  // brings in emptiness, they already hold the average of the pixels that are there. Setting alpha back to 1
  // keeps that average; leaving it lower would let the sharp content show through as a crisp line.
  const power = (e: number, opaque = false) => (
    <feComponentTransfer>
      <feFuncR type="gamma" exponent={e} />
      <feFuncG type="gamma" exponent={e} />
      <feFuncB type="gamma" exponent={e} />
      {opaque && <feFuncA type="linear" slope={0} intercept={1} />}
    </feComponentTransfer>
  );
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden>
      {(["low", "top"] as const).flatMap((edge) =>
        STEPS.map((f, i) => (
          <filter key={`${edge}${i}`} id={`eblur-${edge}-${i + 1}`} x="0" y="0" width="1" height="1" colorInterpolationFilters="linearRGB">
            {power(t.p)}
            <feGaussianBlur stdDeviation={t[edge] * f} edgeMode="duplicate" />
            {power(1 / t.p, true)}
          </filter>
        )),
      )}
    </svg>
  );
}

/**
 * The same edges for the page itself, which scrolls the window. Two progressive blurs sit over the content
 * but under the side columns and the bottom bar; the lower one reaches under the bar to the window's edge, so
 * the note passes beneath the bar instead of being cut off above it.
 */
export function PageFade() {
  const top = useRef<HTMLDivElement>(null);
  const low = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const update = () => {
      raf = 0;
      const end = document.documentElement.scrollHeight - innerHeight;
      top.current?.classList.toggle("on", scrollY > 1);
      low.current?.classList.toggle("on", end - scrollY > 1);
    };
    const soon = () => (raf ||= requestAnimationFrame(update));
    update();
    addEventListener("scroll", soon, { passive: true });
    addEventListener("resize", soon);
    const grow = new ResizeObserver(soon);
    grow.observe(document.body);
    return () => {
      removeEventListener("scroll", soon);
      removeEventListener("resize", soon);
      grow.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <>
      <div ref={top} className="pagefade top" aria-hidden>
        <EdgeBlur edge="top" />
      </div>
      <div ref={low} className="pagefade low" aria-hidden>
        <EdgeBlur edge="low" />
      </div>
    </>
  );
}
