import { motion, usePresence } from "motion/react";
import { useLayoutEffect, useMemo, useRef } from "react";
import { reduced, spring } from "../lib/motion";
import { smoothPath } from "../lib/shape";
import { T } from "../lib/text";
import { Icon } from "./Icon";

const COUNT = 26;
const GRAVITY = 1500;

interface Piece {
  x: number;
  vx: number;
  vy: number;
  spin: number;
  size: number;
  kind: number;
  color: string;
  delay: number;
}

/** Bits of a note thrown up from behind the sign: lines, cards, dots, sparks, in the note's own colours. */
function Burst({ colors }: { colors: string[] }) {
  const box = useRef<HTMLDivElement>(null);
  const pieces = useMemo<Piece[]>(
    () =>
      Array.from({ length: COUNT }, (_, i) => {
        const side = (i / (COUNT - 1)) * 2 - 1;
        return {
          x: side * 90,
          vx: side * 330 + (Math.random() - 0.5) * 150,
          vy: -(560 + Math.random() * 330 - Math.abs(side) * 130),
          spin: (Math.random() - 0.5) * 620,
          size: 9 + Math.random() * 9,
          kind: i % 4,
          color: colors[i % colors.length],
          delay: 90 + Math.random() * 130,
        };
      }),
    [colors]
  );
  useLayoutEffect(() => {
    // Each path is worked out once and handed to the browser: only transforms, no work per frame.
    const runs = [...(box.current?.children ?? [])].map((el, i) => {
      const p = pieces[i];
      const seconds = 1.35;
      const frames = Array.from({ length: 25 }, (_, k) => {
        const t = (k / 24) * seconds;
        const drag = 1 - 0.22 * (k / 24);
        return {
          transform: `translate(${(p.x + p.vx * t * drag).toFixed(1)}px, ${(p.vy * t + (GRAVITY * t * t) / 2).toFixed(1)}px) rotate(${(p.spin * t).toFixed(0)}deg) scale(${Math.min(1, 0.3 + k / 5).toFixed(2)})`,
          opacity: k < 16 ? 1 : (24 - k) / 8,
        };
      });
      return el.animate(frames, { duration: seconds * 1000, delay: p.delay, fill: "both" });
    });
    return () => runs.forEach((r) => r.cancel());
  }, [pieces]);
  return (
    <div ref={box} className="burst" aria-hidden>
      {pieces.map((p, i) => (
        <svg key={i} width={p.size * 2} height={p.size * 2} viewBox="0 0 24 24" style={{ color: p.color }}>
          {p.kind === 0 && <path d="M4 12H20" stroke="currentColor" strokeWidth="6" strokeLinecap="round" />}
          {p.kind === 1 && <path d={smoothPath(4, 5, 16, 14, 5)} fill="currentColor" />}
          {p.kind === 2 && <circle cx="12" cy="12" r="6" fill="currentColor" />}
          {p.kind === 3 && <path d="M12 2C13 9 15 11 22 12C15 13 13 15 12 22C11 15 9 13 2 12C9 11 11 9 12 2Z" fill="currentColor" />}
        </svg>
      ))}
    </div>
  );
}

/** The finished note is there: a sign pops up from behind the bar, says so, and goes down again. */
export function Finale({ colors }: { colors: string[] }) {
  const [here] = usePresence();
  const calm = reduced();
  return (
    <div className="finale" role="status">
      {!calm && here && <Burst colors={colors} />}
      <motion.div
        className="sign"
        initial={calm ? { opacity: 0 } : { y: 96, rotate: -13, scale: 0.8 }}
        animate={calm ? { opacity: 1 } : { y: 0, rotate: -2.5, scale: 1 }}
        exit={calm ? { opacity: 0 } : { y: 104, rotate: 5, scale: 0.92, transition: spring(["navigation", { duration: 0.36, bounce: 0 }]) }}
        transition={spring(["emphasis", { duration: 0.62, bounce: 0.42 }])}
      >
        <Icon n="sparkles" />
        {T.finalReady}
      </motion.div>
    </div>
  );
}
