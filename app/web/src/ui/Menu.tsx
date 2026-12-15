import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { spring } from "../lib/motion";
import { Icon } from "./Icon";

export interface MenuItem {
  icon: string;
  label: string;
  run: () => void;
  danger?: boolean;
}

let show: (m: { x: number; y: number; items: MenuItem[] } | null) => void = () => {};

/** Open a menu at a point, for a right-click or for a "more" button. */
export const openMenu = (x: number, y: number, items: MenuItem[]) => show({ x, y, items });

/** One floating menu for the whole app, above every layer. Closes on a choice, a click outside, Escape or scrolling. */
export function MenuHost() {
  const [m, setM] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [at, setAt] = useState<{ left: number; top: number; origin: string } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  show = setM;

  useEffect(() => {
    if (!m) return;
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setM(null);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setM(null);
    const gone = () => setM(null);
    addEventListener("pointerdown", away, true);
    addEventListener("keydown", key);
    addEventListener("scroll", gone, true);
    addEventListener("resize", gone);
    return () => {
      removeEventListener("pointerdown", away, true);
      removeEventListener("keydown", key);
      removeEventListener("scroll", gone, true);
      removeEventListener("resize", gone);
    };
  }, [m]);

  // Keep the menu inside the window, and let it grow out of the corner nearest the pointer.
  useLayoutEffect(() => {
    if (!m || !box.current) return setAt(null);
    const { width, height } = box.current.getBoundingClientRect();
    const right = m.x + width > innerWidth - 8;
    const below = m.y + height > innerHeight - 8;
    setAt({ left: right ? m.x - width : m.x, top: below ? m.y - height : m.y, origin: `${below ? "bottom" : "top"} ${right ? "right" : "left"}` });
  }, [m]);

  return (
    <AnimatePresence>
      {m && (
        <motion.div
          ref={box}
          key={`${m.x},${m.y}`}
          className="menu floating"
          role="menu"
          style={{ left: at?.left ?? m.x, top: at?.top ?? m.y, transformOrigin: at?.origin, visibility: at ? "visible" : "hidden" }}
          initial={{ opacity: 0, scale: 0.92 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92 }}
          transition={spring("control")}
          onContextMenu={(e) => e.preventDefault()}
        >
          {m.items.map((it) => (
            <button key={it.label} role="menuitem" className={it.danger ? "del" : ""} onClick={() => (setM(null), it.run())}>
              <Icon n={it.icon} />
              {it.label}
            </button>
          ))}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
