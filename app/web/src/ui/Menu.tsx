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

type MenuState = { id: number; x: number; y: number; items: MenuItem[] };
let seq = 0;
let lastClosed: { x: number; y: number; at: number } | null = null;
let show: (m: MenuState | null) => void = () => {};

/** Open a menu at a point, for a right-click or for a "more" button. */
export const openMenu = (x: number, y: number, items: MenuItem[]) => {
  // Clicking the same trigger button while the menu is open closes it on pointerdown; don't reopen on click.
  if (lastClosed && performance.now() - lastClosed.at < 260 && Math.abs(lastClosed.x - x) < 4 && Math.abs(lastClosed.y - y) < 4) {
    lastClosed = null;
    return;
  }
  show({ id: ++seq, x, y, items });
};

/** One floating menu for the whole app, above every layer. Closes on a choice, a click outside, Escape or scrolling. */
export function MenuHost() {
  const [m, setM] = useState<MenuState | null>(null);
  const box = useRef<HTMLDivElement>(null);
  show = setM;

  useEffect(() => {
    if (!m) return;
    const close = () => {
      lastClosed = { x: m.x, y: m.y, at: performance.now() };
      setM(null);
    };
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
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
          key={m.id}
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
