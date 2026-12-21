import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { smoothPath } from "../lib/shape";
import { cornerInset } from "../lib/tokens";
import { iconSvg } from "../ui/Icon";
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
  return COLOR_TOKEN[token] ?? token;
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

const SVG_PRIMS = new Set(["Rect", "Circle", "Line", "Path", "Arrow", "SvgText"]);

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
        bump(n("x") + n("width"), n("y") + n("height"));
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
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const head = Math.min(14, Math.max(8, len * 0.24));
  const half = head * 0.46;
  const bx = x2 - ux * head;
  const by = y2 - uy * head;
  const px = -uy;
  const py = ux;
  const lx = bx + px * half;
  const ly = by + py * half;
  const rx = bx - px * half;
  const ry = by - py * half;
  return (
    <g>
      <line x1={x1} y1={y1} x2={x2 - ux * head * 0.7} y2={y2 - uy * head * 0.7} style={{ stroke: color }} strokeWidth={sw} />
      <path
        d={`M${x2.toFixed(2)},${y2.toFixed(2)} L${lx.toFixed(2)},${ly.toFixed(2)} L${rx.toFixed(2)},${ry.toFixed(2)} Z`}
        style={{ fill: color }}
      />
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

function renderSvgChildren(v: VNode): ReactNode {
  const out: ReactNode[] = [];
  const kids = v.c || [];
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
      return (
        <figure className={`iu-figure${p.bare ? " is-bare" : ""}`} {...cite(p)}>
          <svg
            className="iu-svg"
            viewBox={str(p.viewBox, "0 0 640 360")}
            role="img"
            aria-label={p.label ? str(p.label) : undefined}
          >
            {renderSvgChildren(v)}
          </svg>
        </figure>
      );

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
