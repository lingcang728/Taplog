import { animate } from "motion";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { reduced, spring } from "../lib/motion";
import { smoothPath } from "../lib/shape";
import { cornerInset } from "../lib/tokens";
import { iconInner, iconSvg } from "../ui/Icon";
import { markdownToHtml, renderInline } from "./markdown";

export interface VNode {
  t: string;
  p: Record<string, any>;
  c: Array<string | VNode>;
  v: string;
  /** Names of the event handlers attached to this node (onClick, onChange). */
  e?: string[];
}

export type Fire = (vid: string, event: string, args: unknown[]) => void;

function str(v: unknown, fallback = ""): string {
  return v === undefined || v === null ? fallback : String(v);
}

function num(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function hasEvent(v: VNode, name: string): boolean {
  return Array.isArray(v.e) && v.e.includes(name);
}

function childrenText(v: VNode): string {
  let out = "";
  for (const c of v.c || []) {
    if (typeof c === "string") out += c;
    else if (typeof c === "number") out += String(c);
  }
  // Raw inline HTML (e.g. <strong>...</strong>) is forbidden; never show the literal tags.
  return out.replace(/<\/?[a-zA-Z][^>]*>/g, "");
}

function cite(p: Record<string, any>): { "data-s"?: string; "data-k"?: string } {
  const out: { "data-s"?: string; "data-k"?: string } = {};
  if (p.s !== undefined && p.s !== null && p.s !== "") out["data-s"] = String(p.s);
  if (p.k) out["data-k"] = String(p.k);
  return out;
}

const COLOR_TOKEN: Record<string, string> = {
  ink: "var(--ink)",
  ink2: "var(--ink2)",
  muted: "var(--ink2)",
  paper: "var(--paper)",
  soft: "var(--soft)",
  soft2: "var(--soft2)",
  line: "var(--line)",
  main: "var(--main)",
  mainSoft: "var(--main-soft)",
  theme: "var(--theme)",
  themeSoft: "var(--theme-soft)",
  c1: "var(--c1)",
  c1Soft: "var(--c1-soft)",
  c2: "var(--c2)",
  c2Soft: "var(--c2-soft)",
  c3: "var(--c3)",
  c3Soft: "var(--c3-soft)",
  caveat: "var(--caveat)",
  caveatSoft: "var(--caveat-soft)",
  caveatMid: "var(--caveat-mid)",
  again: "var(--again)",
  againSoft: "var(--again-soft)",
  example: "var(--example)",
  exampleSoft: "var(--example-soft)",
  q: "var(--q)",
  qSoft: "var(--q-soft)",
};

function paint(v: unknown, fallback?: string): string | undefined {
  const token = str(v, "");
  if (!token) return fallback;
  if (token === "none" || token === "currentColor" || token === "transparent") return token;
  return COLOR_TOKEN[token] ?? fallback ?? token;
}

function gap(v: unknown): "sm" | "md" | "lg" {
  return v === "sm" || v === "lg" ? v : "md";
}

function align(v: unknown): "start" | "center" | "stretch" {
  return v === "start" || v === "center" ? v : "stretch";
}

function tone(v: unknown, fallback: string): string {
  return v ? String(v) : fallback;
}

const SVG_PRIMS = new Set(["Rect", "Circle", "Ellipse", "Line", "Path", "Arrow", "SvgText", "Group", "Person", "Frame"]);

/** Models occasionally put SvgText/Arrow directly at the top level without a <Svg> wrapper. */
function implicitSvg(run: VNode[]) {
  let maxX = 0;
  let maxY = 0;
  const bump = (x: number, y: number) => {
    if (Number.isFinite(x)) maxX = Math.max(maxX, x);
    if (Number.isFinite(y)) maxY = Math.max(maxY, y);
  };
  for (const v of run) {
    const p = v.p || {};
    const n = (k: string, d = 0) => num(p[k], d);
    switch (v.t) {
      case "Rect":
      case "Frame":
        bump(n("x") + n("width"), n("y") + n("height"));
        break;
      case "Person":
        bump(n("x") + n("size", 120) * 0.35, n("y") + n("size", 120) / 2);
        break;
      case "Ellipse":
        bump(n("cx") + n("rx"), n("cy") + n("ry"));
        break;
      case "Circle":
        bump(n("cx") + n("r"), n("cy") + n("r"));
        break;
      case "Line":
      case "Arrow":
        bump(Math.max(n("x1"), n("x2")), Math.max(n("y1"), n("y2")));
        break;
      case "SvgText": {
        const size = Math.max(16, n("size", 16));
        const text = childrenText(v);
        const x = n("x");
        const width = p.anchor === "middle" ? text.length * size * 0.55 : p.anchor === "end" ? 0 : text.length * size * 0.6;
        bump(x + width, n("y") + size * 0.4);
        break;
      }
      case "Path":
        for (const m of String(p.d || "").matchAll(/-?\d+(?:\.\d+)?/g)) {
          const x = Number(m[0]);
          maxX = Math.max(maxX, x);
        }
        break;
    }
  }
  const width = Math.max(640, Math.ceil(maxX + 24));
  const height = Math.max(140, Math.ceil(maxY + 24));
  return { width, height };
}

function renderChildren(v: VNode, fire: Fire): ReactNode {
  const out: ReactNode[] = [];
  const kids = v.c || [];
  let svgRun: VNode[] = [];
  const flushSvg = () => {
    if (!svgRun.length) return;
    const run = svgRun;
    svgRun = [];
    // People next to words, without a drawing around them: each stands on its own, whatever place it was given.
    if (run.every((c) => c.t === "Person")) {
      for (const c of run) {
        const size = Math.min(160, num(c.p.size, 120));
        out.push(
          <svg className="iu-person" key={c.v || "p" + out.length} viewBox="-37 -50 74 100" style={{ width: size * 0.74, height: size }} {...cite(c.p)}>
            <PersonShape p={{ ...c.p, x: 0, y: 0, size: 100 }} />
          </svg>
        );
      }
      return;
    }
    const { width, height } = implicitSvg(run);
    out.push(
      <figure className="iu-figure is-bare" key={"svg" + out.length}>
        <svg className="iu-svg" viewBox={`0 0 ${width} ${height}`} role="img">
          {run.map((c, i) => (
            <SvgShape key={c.v || "s" + i} v={c} />
          ))}
        </svg>
      </figure>
    );
  };
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (typeof c === "string") {
      if (c.trim()) {
        flushSvg();
        out.push(c);
      }
      continue;
    }
    if (SVG_PRIMS.has(c.t)) {
      svgRun.push(c);
      continue;
    }
    flushSvg();
    out.push(<Tree key={c.v || "n" + i} v={c} fire={fire} />);
  }
  flushSvg();
  return out;
}

function SliderView({ v, p, fire }: { v: VNode; p: Record<string, any>; fire: Fire }) {
  const min = num(p.min, 0);
  const max = num(p.max, 100);
  const step = num(p.step, 1);
  const propVal = Math.min(max, Math.max(min, num(p.value, min)));
  const [val, setVal] = useState(propVal);
  const active = useRef(false);
  const latest = useRef(propVal);
  latest.current = propVal;

  useEffect(() => {
    if (!active.current) setVal(propVal);
  }, [propVal]);

  const enabled = !p.disabled && hasEvent(v, "onChange");
  const shown =
    p.display !== undefined && p.display !== null ? String(p.display) : String(val);

  return (
    <div className={`iu-slider${enabled ? "" : " is-disabled"}`} {...cite(p)}>
      <div className="iu-slider-head">
        <span className="iu-slider-label">{str(p.label)}</span>
        <output className="iu-slider-value">{shown}</output>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={val}
        disabled={!enabled}
        aria-label={str(p.label)}
        onPointerDown={() => {
          active.current = true;
        }}
        onPointerUp={() => {
          active.current = false;
        }}
        onPointerCancel={() => {
          active.current = false;
        }}
        onKeyDown={() => {
          active.current = true;
        }}
        onKeyUp={() => {
          active.current = false;
        }}
        onBlur={() => {
          active.current = false;
        }}
        onChange={(e) => {
          const next = Number(e.target.value);
          setVal(next);
          fire(v.v, "onChange", [next]);
        }}
      />
    </div>
  );
}

function CheckboxView({ v, p, fire }: { v: VNode; p: Record<string, any>; fire: Fire }) {
  const propChecked = !!p.checked;
  const [checked, setChecked] = useState(propChecked);

  useEffect(() => {
    setChecked(propChecked);
  }, [propChecked]);

  const enabled = !p.disabled && hasEvent(v, "onChange");
  return (
    <label className={`iu-check${enabled ? "" : " is-disabled"}`} {...cite(p)}>
      <input
        type="checkbox"
        checked={checked}
        disabled={!enabled}
        onChange={(e) => {
          const next = e.target.checked;
          setChecked(next);
          fire(v.v, "onChange", [next]);
        }}
      />
      <span className="iu-check-label">{childrenText(v)}</span>
    </label>
  );
}

function svgStyle(p: Record<string, any>): CSSProperties {
  const style: CSSProperties = {};
  const fill = paint(p.fill);
  const stroke = paint(p.stroke);
  if (fill !== undefined) style.fill = fill;
  if (stroke !== undefined) style.stroke = stroke;
  if (p.opacity !== undefined && p.opacity !== null) style.opacity = num(p.opacity, 1);
  return style;
}

function svgStroke(p: Record<string, any>): {
  strokeWidth?: number;
  strokeDasharray?: string;
} {
  const out: { strokeWidth?: number; strokeDasharray?: string } = {};
  if (p.strokeWidth !== undefined && p.strokeWidth !== null) out.strokeWidth = num(p.strokeWidth, 2);
  if (p.dash) out.strokeDasharray = str(p.dash);
  return out;
}

function ArrowShape({ p }: { p: Record<string, any> }) {
  const x1 = num(p.x1, 0);
  const y1 = num(p.y1, 0);
  const x2 = num(p.x2, 0);
  const y2 = num(p.y2, 0);
  const color = paint(p.stroke, "var(--ink)")!;
  const sw = num(p.strokeWidth, 2.5);
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  // `bend` pushes the middle of the line sideways; the head follows the end of the curve.
  const bend = num(p.bend, 0) * 2;
  const cx = (x1 + x2) / 2 - ((y2 - y1) / len) * bend;
  const cy = (y1 + y2) / 2 + ((x2 - x1) / len) * bend;
  const [fx, fy] = bend ? [cx, cy] : [x1, y1];
  const run = Math.hypot(x2 - fx, y2 - fy) || 1;
  const ux = (x2 - fx) / run;
  const uy = (y2 - fy) / run;
  const head = Math.min(14, Math.max(8, len * 0.24));
  const half = head * 0.46;
  const bx = x2 - ux * head;
  const by = y2 - uy * head;
  const at = (a: number, b: number) => `${a.toFixed(2)},${b.toFixed(2)}`;
  return (
    <g>
      <path
        d={`M${at(x1, y1)} Q${at(bend ? cx : (x1 + x2) / 2, bend ? cy : (y1 + y2) / 2)} ${at(x2 - ux * head * 0.7, y2 - uy * head * 0.7)}`}
        style={{ stroke: color, fill: "none" }}
        strokeWidth={sw}
        strokeDasharray={p.dash ? str(p.dash) : undefined}
      />
      <path d={`M${at(x2, y2)} L${at(bx - uy * half, by + ux * half)} L${at(bx + uy * half, by - ux * half)} Z`} style={{ fill: color }} />
    </g>
  );
}

/** Mouth, and what the brows do, on a head of radius 22 around (0, -26). */
const FACES: Record<string, { mouth: string; brows?: string; shut?: boolean }> = {
  calm: { mouth: "M-6,-15 Q0,-12 6,-15" },
  happy: { mouth: "M-9,-18 Q0,-8 9,-18" },
  sad: { mouth: "M-7,-12 Q0,-18 7,-12", brows: "M-12,-34 L-5,-37 M12,-34 L5,-37" },
  angry: { mouth: "M-7,-13 Q0,-17 7,-13", brows: "M-13,-37 L-4,-33 M13,-37 L4,-33" },
  worried: { mouth: "M-7,-14 Q-3.5,-18 0,-14 T7,-14", brows: "M-12,-35 L-5,-38 M12,-35 L5,-38" },
  surprised: { mouth: "M0,-17 a3.4,4 0 1 0 0.01,0", brows: "M-12,-38 Q-8,-41 -4,-38 M12,-38 Q8,-41 4,-38" },
  blank: { mouth: "M-6,-14 H6" },
  tired: { mouth: "M-6,-13 Q0,-15 6,-13", shut: true },
};

/** A person from the chest up. Talks are full of people, and a face says at once how someone feels. */
function PersonShape({ p }: { p: Record<string, any> }) {
  const face = FACES[str(p.mood, "calm")] ?? FACES.calm;
  const look = p.look === "left" ? -5 : p.look === "right" ? 5 : 0;
  const ink = { stroke: "var(--ink)", fill: "none" };
  return (
    <g transform={`translate(${num(p.x, 0)} ${num(p.y, 0)}) scale(${num(p.size, 120) / 100})`} strokeLinecap="round" strokeLinejoin="round">
      <path d="M-36,50 C-36,14 -21,-5 0,-5 C21,-5 36,14 36,50 Z" style={{ fill: paint(p.tone, "var(--theme)") }} />
      <circle cx={0} cy={-26} r={22} style={{ fill: "var(--paper)" }} />
      <path d="M-22.6,-24 A22.6,22.6 0 1 1 22.6,-24 C18,-37 6,-39 -4,-38 C-13,-37 -20,-33 -22.6,-24 Z" style={{ fill: "var(--ink)" }} />
      <g transform={look ? `translate(${look} 0)` : undefined} style={ink} strokeWidth={2.2}>
        {face.shut ? <path d="M-11,-26 h6 M5,-26 h6" /> : <path d="M-8,-26 v0.01 M8,-26 v0.01" strokeWidth={5} />}
        <path d={face.mouth} />
        {face.brows ? <path d={face.brows} transform="translate(0 4)" /> : null}
      </g>
    </g>
  );
}

/** An empty screen, phone or sheet of paper. What is on it is drawn on top. */
function FrameShape({ p }: { p: Record<string, any> }) {
  const [x, y, w, h] = [num(p.x, 0), num(p.y, 0), num(p.width, 200), num(p.height, 140)];
  const box = (a: number, b: number, c: number, d: number, r: number) => smoothPath(a, b, Math.max(1, c), Math.max(1, d), r * cornerInset());
  const edge = { fill: "var(--paper)", stroke: "var(--line)" };
  if (p.kind === "phone")
    return (
      <g>
        <path d={box(x, y, w, h, 20)} style={{ fill: "var(--ink)" }} />
        <path d={box(x + 6, y + 6, w - 12, h - 12, 15)} style={{ fill: "var(--paper)" }} />
        <path d={`M${x + w / 2 - 14},${y + 15} h28`} style={{ stroke: "var(--ink)" }} strokeWidth={5} strokeLinecap="round" />
      </g>
    );
  if (p.kind === "paper") {
    const fold = Math.min(24, w / 4, h / 4);
    return (
      <g strokeWidth={2} strokeLinejoin="round">
        <path d={`M${x},${y} H${x + w - fold} L${x + w},${y + fold} V${y + h} H${x} Z`} style={edge} />
        <path d={`M${x + w - fold},${y} V${y + fold} H${x + w} Z`} style={{ fill: "var(--soft2)", stroke: "var(--line)" }} />
      </g>
    );
  }
  return (
    <g strokeWidth={2}>
      <path d={box(x, y, w, h, 14)} style={edge} />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={x + 18 + i * 14} cy={y + 17} r={4} style={{ fill: "var(--line)" }} />
      ))}
      {p.title ? (
        <text x={x + 64} y={y + 23} fontSize={16} style={{ fill: "var(--ink2)" }}>
          {str(p.title)}
        </text>
      ) : null}
      <path d={`M${x},${y + 34} H${x + w}`} style={{ stroke: "var(--line)" }} />
    </g>
  );
}

function SvgShape({ v }: { v: VNode }) {
  const p = v.p || {};
  switch (v.t) {
    case "Rect": {
      const x = num(p.x, 0);
      const y = num(p.y, 0);
      const w = num(p.width, 0);
      const h = num(p.height, 0);
      const r = num(p.rx, 0);
      const style = svgStyle(p);
      const stroke = svgStroke(p);
      if (r > 0 && w > 0 && h > 0) {
        return (
          <path
            d={smoothPath(x, y, w, h, r * cornerInset())}
            style={style}
            strokeWidth={stroke.strokeWidth}
            strokeDasharray={stroke.strokeDasharray}
            {...cite(p)}
          />
        );
      }
      return (
        <rect
          x={x}
          y={y}
          width={w}
          height={h}
          style={style}
          strokeWidth={stroke.strokeWidth}
          strokeDasharray={stroke.strokeDasharray}
          {...cite(p)}
        />
      );
    }
    case "Circle":
      return (
        <circle
          cx={num(p.cx, 0)}
          cy={num(p.cy, 0)}
          r={num(p.r, 0)}
          style={svgStyle(p)}
          strokeWidth={svgStroke(p).strokeWidth}
          strokeDasharray={svgStroke(p).strokeDasharray}
          {...cite(p)}
        />
      );
    case "Ellipse":
      return <ellipse cx={num(p.cx, 0)} cy={num(p.cy, 0)} rx={num(p.rx, 0)} ry={num(p.ry, 0)} style={svgStyle(p)} {...svgStroke(p)} {...cite(p)} />;
    case "Group":
      return (
        <g
          transform={`translate(${num(p.x, 0)} ${num(p.y, 0)}) rotate(${num(p.rotate, 0)}) scale(${num(p.scale, 1)})`}
          style={svgStyle(p)}
          {...cite(p)}
        >
          {renderSvgChildren(v)}
        </g>
      );
    case "Person":
      return <g {...cite(p)}><PersonShape p={p} /></g>;
    case "Frame":
      return <g {...cite(p)}><FrameShape p={p} /></g>;
    case "Icon": {
      // Placed by its middle, like everything a person would point at.
      const size = p.size === "big" ? 56 : num(p.size, 40);
      return (
        <g
          transform={`translate(${num(p.x, 0) - size / 2} ${num(p.y, 0) - size / 2}) scale(${size / 24})`}
          style={{ stroke: paint(p.tone ?? p.stroke, "var(--theme)"), fill: "none" }}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...cite(p)}
          dangerouslySetInnerHTML={{ __html: iconInner(str(p.name)) }}
        />
      );
    }
    case "Line":
      return (
        <line
          x1={num(p.x1, 0)}
          y1={num(p.y1, 0)}
          x2={num(p.x2, 0)}
          y2={num(p.y2, 0)}
          style={{ stroke: paint(p.stroke, "var(--ink)"), opacity: p.opacity !== undefined ? num(p.opacity, 1) : undefined }}
          strokeWidth={svgStroke(p).strokeWidth ?? 2}
          strokeDasharray={svgStroke(p).strokeDasharray}
          {...cite(p)}
        />
      );
    case "Path":
      return (
        <path
          d={str(p.d)}
          style={svgStyle(p)}
          strokeWidth={svgStroke(p).strokeWidth}
          strokeDasharray={svgStroke(p).strokeDasharray}
          {...cite(p)}
        />
      );
    case "Arrow":
      return <g {...cite(p)}><ArrowShape p={p} /></g>;
    case "SvgText": {
      const anchor: "start" | "middle" | "end" =
        p.anchor === "middle" || p.anchor === "end" ? p.anchor : "start";
      return (
        <text
          x={num(p.x, 0)}
          y={num(p.y, 0)}
          textAnchor={anchor}
          fontSize={Math.max(16, num(p.size, 16))}
          fontWeight={num(p.weight, 400)}
          style={{ fill: paint(p.fill, "var(--ink2)") }}
          {...cite(p)}
        >
          {childrenText(v)}
        </text>
      );
    }
    default:
      return null;
  }
}

/** What a `When` shows inside a drawing are shapes like the others around it. */
function shown(kids: Array<string | VNode>): Array<string | VNode> {
  return kids.flatMap((k) => (typeof k === "string" || k.t !== "When" ? [k] : k.p.show ? shown(k.c || []) : []));
}

/**
 * Small slips in a drawing are put right here. Nothing covers a face: a label goes above the head
 * instead, an object beside it. And no label lies on an earlier one: it takes the next free line.
 */
export function tidy(given: Array<string | VNode>): Array<string | VNode> {
  const kids = shown(given);
  const heads = kids.flatMap((k) => {
    if (typeof k === "string" || k.t !== "Person") return [];
    const size = num(k.p.size, 120);
    return [{ x: num(k.p.x, 0), top: num(k.p.y, 0) - size * 0.49, h: size * 0.46, r: size * 0.23 }];
  });
  const labels: { x: number; w: number; y: number; size: number }[] = [];
  return kids.map((k) => {
    if (typeof k === "string") return k;
    if (k.t === "Icon") {
      const [x, y, r] = [num(k.p.x, 0), num(k.p.y, 0), num(k.p.size, 40) / 2];
      const h = heads.find((h) => Math.abs(x - h.x) < h.r + r * 0.7 && y + r > h.top + 4 && y - r < h.top + h.h * 0.9);
      return h ? { ...k, p: { ...k.p, x: h.x + (x < h.x ? -1 : 1) * (h.r + r + 8) } } : k;
    }
    if (k.t !== "SvgText") return k;
    const size = Math.max(16, num(k.p.size, 16));
    const w = [...childrenText(k)].reduce((n, c) => n + (c > "\u2e80" ? size : size * 0.55), 0);
    const x = num(k.p.x, 0) - (k.p.anchor === "middle" ? w / 2 : k.p.anchor === "end" ? w : 0);
    const at = num(k.p.y, 0);
    const face = heads.find((h) => x < h.x + h.r && x + w > h.x - h.r && at > h.top - 4 && at - size * 0.8 < h.top + h.h);
    let y = face ? face.top - 12 : at;
    const under = () => labels.find((l) => x < l.x + l.w && x + w > l.x && Math.abs(y - l.y) < Math.min(size, l.size) * 0.8);
    // Above a head the free line is further up, everywhere else further down.
    for (let n = 0, l = under(); l && n < 6; n++, l = under()) y = l.y + (face ? -1 : 1) * Math.max(size, l.size) * 1.3;
    labels.push({ x, w, y, size });
    return y === at ? k : { ...k, p: { ...k.p, y } };
  });
}

/** True while the block is still being written. */
export const Drafting = createContext(false);

/**
 * A drawing, framed to what is in it. The model guesses the height before it has drawn anything, which
 * leaves empty paper or cuts something off. While it is drawn the given frame stays, so nothing jumps.
 */
function Drawing({ v }: { v: VNode }) {
  const p = v.p || {};
  const drafting = useContext(Drafting);
  const svg = useRef<SVGSVGElement>(null);
  const given = str(p.viewBox, "0 0 640 360");
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    if (drafting) {
      first.current = false;
      el.setAttribute("viewBox", given);
      return;
    }
    const b = el.getBBox();
    if (!b.width || !b.height) return void el.setAttribute("viewBox", given);
    // Labels keep about one size across the note, in a drawing over the full width and in a small one in a card.
    const w = Math.max(el.clientWidth * 0.56, b.width + 40);
    const to = [b.x + b.width / 2 - w / 2, b.y - 20, w, Math.max(96, b.height + 40)];
    const from = (el.getAttribute("viewBox") ?? given).split(/[\s,]+/).map(Number);
    if (from.every((n, i) => Math.abs(n - to[i]) < 1)) return;
    const jump = first.current || reduced() || from.length !== 4 || from.some((n) => !Number.isFinite(n));
    first.current = false;
    const set = (k: number) => el.setAttribute("viewBox", to.map((n, i) => (from[i] + (n - from[i]) * k).toFixed(2)).join(" "));
    if (jump) return void el.setAttribute("viewBox", to.map((n) => n.toFixed(2)).join(" "));
    const run = animate(0, 1, { ...spring("layout"), onUpdate: set });
    return () => run.stop();
  }, [v, drafting, given]);
  return (
    <figure className={`iu-figure${p.bare ? " is-bare" : ""}`} {...cite(p)}>
      <svg ref={svg} className="iu-svg" role="img" aria-label={p.label ? str(p.label) : undefined}>
        {renderSvgChildren(v)}
      </svg>
    </figure>
  );
}

function renderSvgChildren(v: VNode): ReactNode {
  const out: ReactNode[] = [];
  const kids = tidy(v.c || []);
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    if (typeof c === "string") continue;
    out.push(<SvgShape key={c.v || "s" + i} v={c} />);
  }
  return out;
}

export function Tree({ v, fire }: { v: VNode; fire: Fire }) {
  const p = v.p || {};

  switch (v.t) {
    case "Stack":
      return (
        <div className={`iu-stack iu-gap-${gap(p.gap)}`} {...cite(p)}>
          {renderChildren(v, fire)}
        </div>
      );

    case "Row":
      return (
        <div className={`iu-row iu-gap-${gap(p.gap)} iu-align-${align(p.align)}`} {...cite(p)}>
          {renderChildren(v, fire)}
        </div>
      );

    case "Card":
      return (
        <div className={`iu-card iu-tone-${tone(p.tone, "soft")}`} {...cite(p)}>
          {renderChildren(v, fire)}
        </div>
      );

    case "Heading": {
      const level = Math.min(4, Math.max(2, Math.round(num(p.level, 3))));
      const Tag: "h4" | "h5" | "h6" = level === 2 ? "h4" : level === 3 ? "h5" : "h6";
      return (
        <Tag
          className={`iu-heading iu-h${level}`}
          {...cite(p)}
          dangerouslySetInnerHTML={{ __html: renderInline(childrenText(v)) }}
        />
      );
    }

    case "Text":
      return (
        <p
          className={`iu-text iu-size-${str(p.size, "md")} iu-tone-${tone(p.tone, "ink")}`}
          {...cite(p)}
          dangerouslySetInnerHTML={{ __html: renderInline(childrenText(v)) }}
        />
      );

    case "Badge":
      return (
        <span className={`iu-badge iu-tone-${tone(p.tone, "theme")}`} {...cite(p)}>
          {childrenText(v)}
        </span>
      );

    case "Stat":
      return (
        <div className={`iu-stat iu-stat-${tone(p.tone, "ink")}`} {...cite(p)}>
          <div className="iu-stat-label">{str(p.label)}</div>
          <div className="iu-stat-value">{str(p.value)}</div>
        </div>
      );

    case "Icon": {
      const big = p.size === "big";
      return (
        <span
          className={`iu-icon iu-icon-tone-${tone(p.tone, "theme")}`}
          {...cite(p)}
          dangerouslySetInnerHTML={{ __html: iconSvg(str(p.name), big ? "big" : "") }}
        />
      );
    }

    case "Bubble":
      return (
        <div className={`iu-bubble-row is-${p.side === "right" ? "right" : "left"}`} {...cite(p)}>
          {p.who ? <span className="iu-bubble-who">{str(p.who)}</span> : null}
          <p
            className={`iu-bubble iu-tone-${tone(p.tone, p.side === "right" ? "theme" : "soft")}`}
            dangerouslySetInnerHTML={{ __html: renderInline(childrenText(v)) }}
          />
        </div>
      );

    case "Divider":
      return <hr className="iu-divider" {...cite(p)} />;

    case "Button": {
      const clickable = hasEvent(v, "onClick");
      return (
        <button
          type="button"
          className={`iu-btn iu-btn-${str(p.variant, "soft")}`}
          disabled={!!p.disabled}
          onClick={clickable ? () => fire(v.v, "onClick", []) : undefined}
          {...cite(p)}
        >
          {childrenText(v)}
        </button>
      );
    }

    case "Slider":
      return <SliderView v={v} p={p} fire={fire} />;

    case "Checkbox":
      return <CheckboxView v={v} p={p} fire={fire} />;

    case "Progress": {
      const max = num(p.max, 100) || 100;
      const value = Math.max(0, Math.min(max, num(p.value, 0)));
      return (
        <div className="iu-progress" {...cite(p)}>
          <div
            className={`iu-progress-bar iu-fill-${tone(p.tone, "theme")}`}
            style={{ width: `${(value / max) * 100}%` }}
          />
        </div>
      );
    }

    case "Code": {
      const lines: string[] = Array.isArray(p.lines)
        ? p.lines.map((x: unknown) => String(x))
        : childrenText(v).split("\n");
      const highlight = new Set<number>(
        Array.isArray(p.highlight) ? p.highlight.map((n: unknown) => Number(n)) : []
      );
      return (
        <pre className="iu-code" {...cite(p)}>
          {lines.map((line, i) => (
            <span key={i} className={`iu-code-line${highlight.has(i + 1) ? " is-hl" : ""}`}>
              {line || " "}
            </span>
          ))}
        </pre>
      );
    }

    case "Table": {
      const head: string[] = Array.isArray(p.head) ? p.head.map((x: unknown) => String(x)) : [];
      const rows: any[] = Array.isArray(p.rows) ? p.rows : [];
      return (
        <div className="iu-table-wrap" {...cite(p)}>
          <table className="iu-table">
            {head.length > 0 && (
              <thead>
                <tr>
                  {head.map((h, i) => (
                    <th key={i} dangerouslySetInnerHTML={{ __html: renderInline(h) }} />
                  ))}
                </tr>
              </thead>
            )}
            <tbody>
              {rows.map((row, ri) => {
                const isObj = row && typeof row === "object" && !Array.isArray(row);
                const cells: unknown[] = Array.isArray(row) ? row : isObj && Array.isArray(row.cells) ? row.cells : [];
                const rowAttrs = isObj
                  ? {
                      "data-s": row.s ? String(row.s) : undefined,
                      "data-k": row.k ? String(row.k) : undefined,
                    }
                  : {};
                return (
                  <tr key={ri} {...rowAttrs}>
                    {cells.map((cell, ci) => (
                      <td key={ci} dangerouslySetInnerHTML={{ __html: renderInline(cell) }} />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      );
    }

    case "Svg":
      return <Drawing v={v} />;

    case "When":
      if (!p.show) return null;
      return <>{renderChildren(v, fire)}</>;

    case "Markdown":
      return (
        <div
          className="iu-md"
          {...cite(p)}
          dangerouslySetInnerHTML={{ __html: markdownToHtml(p.md || "") }}
        />
      );

    default: {
      // Unknown tags never become a visible "Unsupported component" error banner: keep whatever
      // children the model wrote so the note still reads normally.
      const text = childrenText(v);
      const child = renderChildren(v, fire);
      const hasChild = Array.isArray(child) && child.length > 0;
      if (hasChild) return <div className="iu-stack iu-gap-md" {...cite(p)}>{child}</div>;
      if (text.trim()) return <p className="iu-text iu-size-md iu-tone-ink" {...cite(p)}>{text}</p>;
      return null;
    }
  }
}
