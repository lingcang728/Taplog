import { type RefObject, useEffect, useRef } from "react";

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

/**
 * The same fades for the page itself, which scrolls the window. Two strips in the page colour sit over the
 * content but under the side columns and the bottom bar. `bottom` keeps the lower one above the bar.
 */
export function PageFade({ bottom = 0 }: { bottom?: number }) {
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
      <div ref={top} className="pagefade top" aria-hidden />
      <div ref={low} className="pagefade low" style={{ bottom }} aria-hidden />
    </>
  );
}
