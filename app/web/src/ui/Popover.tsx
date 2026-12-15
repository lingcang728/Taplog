import { AnimatePresence, motion } from "motion/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { spring } from "../lib/motion";
import { Icon } from "./Icon";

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
      <button className="round" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon n={icon} />
      </button>
      {/* Panels grow out of the button that opened them and shrink back into it. */}
      <AnimatePresence>
        {open && (
          <motion.div
            className={cls}
            initial={{ opacity: 0, scale: 0.92, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.92, y: -6 }}
            transition={spring("control")}
          >
            {children(() => setOpen(false))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
