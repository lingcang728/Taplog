import type { ReactNode } from "react";

/**
 * People in drawings: flat figures with small heads and big, simple bodies. Who someone is shows in the
 * outline (build, hair, what they wear), how they feel in the posture; a face only appears when a feeling
 * is given. Everyone called by the same `who` looks the same everywhere, and different people look different.
 *
 * All shapes stand in a box from -50 to 50, feet or lower edge at 50, head around (0, -31).
 */

type Hair = "short" | "swept" | "long" | "bob" | "bun" | "ponytail" | "curly" | "bald" | "beard" | "cap" | "scarf";
type Build = "broad" | "slim" | "round" | "tall";
type Wear = "plain" | "shirt" | "tie" | "coat" | "hoodie" | "glasses" | "headphones" | "neckerchief";

export const HAIRS: Hair[] = ["swept", "bob", "curly", "beard", "long", "short", "bun", "bald", "ponytail"];
const BUILDS: Build[] = ["broad", "slim", "round", "tall"];
const WEARS: Wear[] = ["plain", "shirt", "hoodie", "coat", "glasses", "plain", "neckerchief"];

const BODY: Record<Build, string> = {
  broad: "M-36,50 C-39,12 -29,-6 -7,-12 L7,-12 C29,-6 39,12 36,50 Z",
  slim: "M-23,50 C-25,18 -20,-7 -6,-12 L6,-12 C20,-7 25,18 23,50 Z",
  round: "M-33,50 C-46,24 -30,-7 -6,-11 L6,-11 C30,-7 46,24 33,50 Z",
  tall: "M-34,50 L-22,3 C-20,-8 -13,-13 -5,-13 L5,-13 C13,-13 20,-8 22,3 L34,50 Z",
};

/** Hair behind the head, and over it. */
const HAIR: Record<Hair, { back?: string; front?: string; tint?: boolean }> = {
  short: { front: "M-11.8,-30 C-13.5,-43 -6,-47.5 1,-47 C10,-47 13.5,-41 11.8,-30 C10,-37 6,-39.5 0,-39.5 C-6,-39.5 -10,-37 -11.8,-30 Z" },
  swept: { front: "M-11.8,-29 C-15,-43 -6,-51 7,-50 C16,-48 14,-38 11.8,-31 C10,-37 5,-41 -2,-38.5 C-7,-37 -10,-34 -11.8,-29 Z" },
  long: {
    back: "M-14,-31 C-16,-51 16,-51 14,-31 C13,-19 20,-9 17,3 C8,8 -8,8 -17,3 C-20,-9 -13,-19 -14,-31 Z",
    front: "M-11.8,-28 C-13,-42 -5,-46 1,-46 C9,-46 13,-41 11.8,-28 C10,-36 7,-40 3,-41.5 C-1,-38 -8,-37 -11.8,-28 Z",
  },
  bob: { back: "M-14.5,-32 C-16,-51 16,-51 14.5,-32 L16,-18 C9,-14.5 -9,-14.5 -16,-18 Z", front: "M-12,-30 C-13,-46 13,-46 12,-30 C7,-35 -7,-35 -12,-30 Z" },
  bun: { back: "M0,-58 a6.5,6.5 0 1 1 -0.01,0 Z", front: "M-11.8,-30 C-13.5,-43 -6,-47.5 0,-47.5 C6,-47.5 13.5,-43 11.8,-30 C9,-38 4,-41 0,-41 C-4,-41 -9,-38 -11.8,-30 Z" },
  ponytail: { back: "M5,-46 C24,-50 27,-28 19,-9 C17,-20 14,-30 7,-36 Z", front: "M-11.8,-30 C-13.5,-43 -6,-47.5 1,-47 C10,-47 13.5,-41 11.8,-30 C9,-37 3,-42 -4,-39 C-8,-37 -10,-34 -11.8,-30 Z" },
  curly: { back: "M-12,-24 a6.5,6.5 0 0 1 -4,-10 a7,7 0 0 1 5,-10 a8,8 0 0 1 11,-6 a8,8 0 0 1 12,6 a7,7 0 0 1 4,10 a6.5,6.5 0 0 1 -4,10 Z", front: "M-11.5,-32 a5,5 0 0 1 4,-8 a5.5,5.5 0 0 1 8,-2 a5.5,5.5 0 0 1 8,3 a4.5,4.5 0 0 1 3,7 C6,-36 -6,-36 -11.5,-32 Z" },
  bald: {},
  beard: { front: "M-11.8,-31 C-13.5,-44 -6,-47 0,-47 C7,-47 13.5,-43 11.8,-31 C10,-38 5,-40 0,-40 C-5,-40 -10,-38 -11.8,-31 Z M-11.4,-30 C-11,-12 11,-12 11.4,-30 C7,-25 4,-26.5 0,-26.5 C-4,-26.5 -7,-25 -11.4,-30 Z" },
  cap: { front: "M-12.5,-34 C-13,-49 13,-49 12.5,-34 L22,-33 C22,-30.5 16,-30 12,-30.5 L-12.5,-31 Z", tint: true },
  scarf: { back: "M-14.5,-30 C-16,-51 16,-51 14.5,-30 C16,-16 13,-8 0,-6 C-13,-8 -16,-16 -14.5,-30 Z", front: "M-13,-29 C-14,-47 14,-47 13,-29 C10,-39 5,-41 0,-41 C-5,-41 -10,-39 -13,-29 Z", tint: true },
};

/** Small signs of a feeling, and how the head is held: [tilt, forward, down]. */
const MOODS: Record<string, { hold: [number, number, number]; mouth?: string; brows?: string; shut?: boolean }> = {
  happy: { hold: [-5, 0, -1], mouth: "M-4.5,-26 Q0,-21 4.5,-26" },
  sad: { hold: [10, 3, 4], mouth: "M-3.5,-23.5 Q0,-26 3.5,-23.5", shut: true },
  angry: { hold: [5, 4, 1], mouth: "M-3.5,-24 H3.5", brows: "M-7.5,-36 L-2.5,-34 M7.5,-36 L2.5,-34" },
  worried: { hold: [7, 1, 2], mouth: "M-3.5,-24 Q-1.7,-26 0,-24 T3.5,-24", brows: "M-7,-34.5 L-3,-36.5 M7,-34.5 L3,-36.5" },
  surprised: { hold: [-4, -1, -3], mouth: "M0,-26.5 a2,2.4 0 1 0 0.01,0", brows: "M-7,-36.5 Q-5,-38 -3,-36.5 M7,-36.5 Q5,-38 3,-36.5" },
  tired: { hold: [14, 4, 5], mouth: "M-3,-24 H3", shut: true },
};

const hash = (s: string) => [...s].reduce((n, c) => Math.imul(n ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const pick = <V,>(list: readonly V[], given: unknown, seed: number): V => (list.includes(given as V) ? (given as V) : list[seed % list.length]);

/** How someone looks: what was said about them, and for the rest something that stays the same for them. */
export function looks(p: Record<string, any>) {
  const seed = hash(String(p.who || p.tone || "theme"));
  const hair = (Object.keys(HAIR) as Hair[]).includes(p.hair) ? (p.hair as Hair) : HAIRS[seed % HAIRS.length];
  const wear = pick([...WEARS, "tie", "headphones"] as Wear[], p.wear, (seed >>> 5) % WEARS.length);
  const skin = Number(p.skin) >= 1 && Number(p.skin) <= 5 ? Math.round(Number(p.skin)) : 1 + ((seed >>> 9) % 5);
  // Brown hair on brown skin would melt into one shape.
  const shade = p.age === "old" ? 4 : skin > 3 ? 1 : 1 + ((seed >>> 13) % 3);
  return { hair, wear, skin, shade, build: pick(BUILDS, p.build, seed >>> 3), child: p.age === "child" };
}

export function Figure({ p, color, soft }: { p: Record<string, any>; color: string; soft: string }): ReactNode {
  const { hair, wear, skin, shade, build, child } = looks(p);
  const mood = MOODS[String(p.mood)];
  const [tilt, ahead, down] = mood?.hold ?? [0, 0, 0];
  const side = p.look === "left" ? -1 : 1;
  const turn = p.look === "left" ? -2.6 : p.look === "right" ? 2.6 : 0;
  const h = HAIR[hair];
  const flesh = `var(--skin-${skin})`;
  const hairFill = h.tint ? soft : `var(--hair-${shade})`;
  const line = { stroke: "var(--ink)", fill: "none" };
  const head = (
    <g transform={`translate(${ahead * side} ${down}) rotate(${tilt * side} 0 -14)`}>
      {h.back && <path d={h.back} style={{ fill: hairFill }} />}
      <path d="M-5,-24 L-5.5,-8 C-3,-4 3,-4 5.5,-8 L5,-24 Z" style={{ fill: flesh }} />
      {/* The shadow under the chin is all it takes to lift a flat head off the neck. */}
      <path d="M-5,-20 C-2,-15.5 3,-15.5 5,-20 L5,-23 L-5,-23 Z" style={{ fill: "var(--ink)", opacity: 0.16 }} />
      <ellipse cx={0} cy={-31} rx={11} ry={13} style={{ fill: flesh }} />
      {h.front && <path d={h.front} style={{ fill: hairFill }} />}
      {mood && (
        <g transform={`translate(${turn} 0)`} style={line} strokeWidth={1.5}>
          {mood.shut ? <path d="M-6.5,-30.5 h4 M2.5,-30.5 h4" /> : <path d="M-4.6,-31 v0.01 M4.6,-31 v0.01" strokeWidth={2.8} />}
          {mood.mouth && hair !== "beard" && <path d={mood.mouth} />}
          {mood.brows && <path d={mood.brows} />}
        </g>
      )}
      {wear === "glasses" && (
        <g transform={`translate(${turn} 0)`} style={line} strokeWidth={1.4}>
          <circle cx={-4.8} cy={-31} r={3.9} />
          <circle cx={4.8} cy={-31} r={3.9} />
          <path d="M-0.9,-31 H0.9" />
        </g>
      )}
      {wear === "headphones" && (
        <g>
          <path d="M-12.5,-31 C-13.5,-52 13.5,-52 12.5,-31" style={line} strokeWidth={2.4} />
          <path d="M-12.5,-35 v8 M12.5,-35 v8" style={line} strokeWidth={5} />
        </g>
      )}
    </g>
  );
  return (
    <g transform={child ? "translate(0 15) scale(.7)" : undefined} strokeLinecap="round" strokeLinejoin="round">
      {wear === "hoodie" && <path d="M-17,-7 C-20,-24 20,-24 17,-7 C10,2 -10,2 -17,-7 Z" style={{ fill: color }} />}
      <path d={BODY[build]} style={{ fill: color }} />
      {/* Where the arms lie against the body. */}
      <path d={build === "slim" ? "M-14,50 C-14,36 -15,28 -13,18 M14,50 C14,36 15,28 13,18" : "M-21,50 C-20,36 -21,26 -18,15 M21,50 C20,36 21,26 18,15"} style={{ stroke: "var(--ink)", opacity: 0.2, fill: "none" }} strokeWidth={1.8} />
      {(wear === "coat" || wear === "tie") && <path d="M-6.5,-12.2 L0,16 L6.5,-12.2 Z" style={{ fill: "var(--paper)" }} />}
      {wear === "coat" && <path d="M-6.5,-12.2 L-13,3 L0,24 L13,3 L6.5,-12.2 M0,24 V50" style={{ stroke: "var(--ink)", opacity: 0.24, fill: "none" }} strokeWidth={1.8} />}
      {wear === "tie" && <path d="M-2.4,-7 L2.4,-7 L3.6,11 L0,16 L-3.6,11 Z" style={{ fill: "var(--ink)" }} />}
      {wear === "shirt" && <path d="M-7,-12 L-10,-4 L0,0 L10,-4 L7,-12 Z" style={{ fill: soft }} />}
      {wear === "hoodie" && <path d="M-4,2 V15 M4,2 V13" style={{ stroke: "var(--paper)", fill: "none" }} strokeWidth={1.8} />}
      {head}
      {wear === "neckerchief" && <path d="M-9,-12 C-4,-6 4,-6 9,-12 L11,-5 C5,1 1,1 3,13 L-4,11 C-3,2 -7,0 -11,-5 Z" style={{ fill: soft }} />}
    </g>
  );
}
