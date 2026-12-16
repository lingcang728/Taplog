import { AnimatePresence } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { Glass } from "./Glass";
import { Morph } from "./Morph";

/** A round button that opens a small panel. Closes on Escape, on a click outside, and after a choice. */
export function Popover({ icon, label, cls, children }: { icon: string; label: string; cls: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", away);
    addEventListener("keydown", key);
    return () => {
      removeEventListener("pointerdown", away);
      removeEventListener("keydown", key);
    };
  }, [open]);
  return (
    <div className="popwrap" ref={root}>
      <button className="round" data-glass-host="" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Glass />
        <Icon n={icon} />
      </button>
      {/* Panels grow out of a capsule under the button and fold back into it. */}
      <AnimatePresence>
        {open && (
          <Morph className={cls} from="top" glass={{}}>
            {children(() => setOpen(false))}
          </Morph>
        )}
      </AnimatePresence>
    </div>
  );
}
