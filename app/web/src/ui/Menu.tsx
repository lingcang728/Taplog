import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Morph } from "./Morph";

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

  // Keep the menu inside the window. It grows from the corner at the pointer, so a menu that would run
  // off the bottom or the right is held by that edge instead.
  const W = 184;
  const H = (m?.items.length ?? 0) * 36 + 14;
  const right = !!m && m.x + W > innerWidth - 8;
  const below = !!m && m.y + H > innerHeight - 8;
  const place = m && {
    ...(right ? { right: innerWidth - m.x } : { left: m.x }),
    ...(below ? { bottom: innerHeight - m.y } : { top: m.y }),
  };

  return (
    <AnimatePresence>
      {m && (
        <Morph
          key={`${m.x},${m.y}`}
          boxRef={box}
          className="menu floating"
          role="menu"
          from={below ? "bottom" : "top"}
          style={place!}
          onContextMenu={(e) => e.preventDefault()}
        >
          {m.items.map((it) => (
            <button key={it.label} role="menuitem" className={it.danger ? "del" : ""} onClick={() => (setM(null), it.run())}>
              <Icon n={it.icon} />
              {it.label}
            </button>
          ))}
        </Morph>
      )}
    </AnimatePresence>
  );
}
