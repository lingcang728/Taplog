import React, { useState } from "react";
import { fmtMs } from "../api";
import type { LiveQuestion, NoteDocument, SourceKind } from "../types";

interface DualTimelineProps {
  note: NoteDocument;
  durationMs: number;
  currentMs: number;
  activeSectionId: string | null;
  activeBlockId: string | null;
  questions: LiveQuestion[];
  selectedQuestionId: string | null;
  onSelectBlock: (blockId: string) => void;
  onSeekMs: (ms: number, blockId?: string) => void;
  onSelectQuestion: (q: LiveQuestion) => void;
}

const KIND_COLOR: Record<SourceKind, string> = {
  main: "var(--theme)",
  again: "var(--again)",
  caveat: "var(--caveat)",
  example: "var(--example)",
};

const KIND_LABEL: Record<SourceKind, string> = {
  main: "Main",
  again: "Revisited",
  caveat: "Caveat",
  example: "Example",
};

export const DualTimeline: React.FC<DualTimelineProps> = ({
  note,
  durationMs,
  currentMs,
  activeSectionId,
  activeBlockId,
  questions,
  selectedQuestionId,
  onSelectBlock,
  onSeekMs,
  onSelectQuestion,
}) => {
  const [hoverLabel, setHoverLabel] = useState<string | null>(null);
  const [hoveredBlockId, setHoveredBlockId] = useState<string | null>(null);

  const safeDur = Math.max(durationMs, 1000);
  const H = 264;
  const W = 312;
  const miniX = 6;
  const miniW = 112;
  const talkX = 228;
  const talkW = 24;
  const qaX = 268;
  const qaW = 24;
  const padY = 12;
  const usableH = H - padY * 2;

  const blocks = note.blocks;
  const blockCount = Math.max(blocks.length, 1);
  const blockH = Math.max(7, usableH / blockCount - 3);

  const yForBlock = (idx: number) => padY + (idx / blockCount) * usableH + blockH / 2;
  const yForMs = (ms: number) => padY + Math.min(1, Math.max(0, ms / safeDur)) * usableH;

  const totalMin = Math.ceil(safeDur / 60000);
  const stepMin = totalMin > 30 ? 10 : totalMin > 12 ? 5 : 2;
  const ticks: number[] = [];
  for (let m = stepMin; m < totalMin; m += stepMin) ticks.push(m);

  const playheadY = yForMs(currentMs);
  const focusBlockId = hoveredBlockId || activeBlockId;

  return (
    <div className="flex min-h-[210px] flex-1 flex-col rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-3">
      <div className="mb-1.5 grid grid-cols-[1fr_auto_36px] items-baseline gap-2 px-1 text-[11px] font-medium tracking-wide text-[var(--muted)]">
        <span>Notes ({blocks.length})</span>
        <span className="tabular-nums">0–{Math.max(1, Math.round(safeDur / 60000))}m</span>
        <span className="text-center text-[var(--qa)]">Q</span>
      </div>

      <div className="relative flex min-h-0 flex-1 items-center justify-center">
        <svg viewBox={`0 0 ${W} ${H}`} className="h-full max-h-[280px] w-full select-none">
          {/* Left: Notes minimap track */}
          <rect
            x={miniX}
            y={padY - 4}
            width={miniW}
            height={usableH + 8}
            rx={8}
            fill="var(--bg)"
            stroke="var(--line)"
            strokeWidth={1}
          />

          {/* Minimap block bars */}
          {blocks.map((b, idx) => {
            const by = padY + (idx / blockCount) * usableH;
            const isActive =
              b.id === focusBlockId || (!focusBlockId && b.section === activeSectionId);
            const hasCaveat = b.sources.some((s) => s.kind === "caveat");
            const primaryKind = b.sources[0]?.kind || "main";
            return (
              <g
                key={b.id}
                className="cursor-pointer"
                onClick={() => onSelectBlock(b.id)}
                onMouseEnter={() => {
                  setHoveredBlockId(b.id);
                  setHoverLabel(b.title);
                }}
                onMouseLeave={() => {
                  setHoveredBlockId(null);
                  setHoverLabel(null);
                }}
              >
                <rect
                  x={miniX + 5}
                  y={by}
                  width={miniW - 10}
                  height={Math.max(5.5, blockH)}
                  rx={3.5}
                  fill={
                    isActive
                      ? hasCaveat
                        ? "var(--caveat-soft)"
                        : "var(--theme-soft)"
                      : "var(--paper)"
                  }
                  stroke={isActive ? KIND_COLOR[primaryKind] : "var(--line)"}
                  strokeWidth={isActive ? 1.5 : 0.8}
                  strokeDasharray={hasCaveat ? "3 2" : undefined}
                />
                {blockH >= 9.5 && (
                  <text
                    x={miniX + 10}
                    y={by + Math.max(5.5, blockH) / 2}
                    dominantBaseline="central"
                    fontSize={blockH >= 13 ? 8.5 : 7.6}
                    fontWeight={isActive ? 600 : 400}
                    fill={isActive ? "var(--ink)" : "var(--muted)"}
                  >
                    {b.title.slice(0, 16)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Middle: Bezier connectors */}
          {blocks.map((b, idx) => {
            const isActive =
              b.id === focusBlockId ||
              (!focusBlockId && b.section === activeSectionId) ||
              (!focusBlockId && !activeSectionId && idx === 0);
            const y1 = yForBlock(idx);
            return b.sources.map((src, sIdx) => {
              const startMs = src.startMs ?? 0;
              const endMs = src.endMs ?? startMs + 5000;
              const y2 = yForMs((startMs + endMs) / 2);
              const isCaveat = src.kind === "caveat";
              if (!isActive && !isCaveat) return null;
              const cx1 = miniX + miniW + 42;
              const cx2 = talkX - 42;
              return (
                <path
                  key={`${b.id}-${sIdx}`}
                  d={`M ${miniX + miniW - 4} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${talkX} ${y2}`}
                  fill="none"
                  stroke={KIND_COLOR[src.kind]}
                  strokeWidth={isActive ? 2 : 1.1}
                  strokeDasharray={isCaveat ? "4 3" : undefined}
                  opacity={isActive ? 0.88 : 0.28}
                  className="pointer-events-none transition-opacity duration-150"
                />
              );
            });
          })}

          {/* Right: Talk chronological timeline bar */}
          <rect
            x={talkX}
            y={padY - 4}
            width={talkW}
            height={usableH + 8}
            rx={7}
            fill="var(--soft)"
            stroke="var(--line)"
            strokeWidth={1}
            className="cursor-pointer"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = (e.clientY - rect.top) / rect.height;
              onSeekMs(Math.round(Math.min(1, Math.max(0, ratio)) * safeDur));
            }}
          />

          {/* Minute ticks */}
          {ticks.map((m) => {
            const ty = yForMs(m * 60000);
            return (
              <text
                key={m}
                x={talkX - 5}
                y={ty + 3}
                fontSize={9}
                textAnchor="end"
                fill="var(--muted)"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {m}&apos;
              </text>
            );
          })}

          {/* Colored segments on talk bar */}
          {blocks.map((b) =>
            b.sources.map((src, sIdx) => {
              const yStart = yForMs(src.startMs ?? 0);
              const yEnd = yForMs(src.endMs ?? (src.startMs ?? 0) + 5000);
              const sh = Math.max(4.5, yEnd - yStart);
              const isActive =
                b.id === focusBlockId || (!focusBlockId && b.section === activeSectionId);
              return (
                <rect
                  key={`seg-${b.id}-${sIdx}`}
                  x={talkX + 2.5}
                  y={yStart}
                  width={talkW - 5}
                  height={sh}
                  rx={2.5}
                  fill={KIND_COLOR[src.kind]}
                  opacity={isActive ? 0.95 : 0.36}
                  className="cursor-pointer transition-opacity duration-150"
                  onClick={() => onSeekMs(src.startMs ?? 0, b.id)}
                  onMouseEnter={() => {
                    setHoveredBlockId(b.id);
                    setHoverLabel(`${fmtMs(src.startMs ?? 0)} · ${KIND_LABEL[src.kind]} — ${b.title}`);
                  }}
                  onMouseLeave={() => {
                    setHoveredBlockId(null);
                    setHoverLabel(null);
                  }}
                />
              );
            })
          )}

          {/* Current playhead line */}
          <rect
            x={talkX - 3}
            y={playheadY - 1.5}
            width={talkW + 6}
            height={3}
            rx={1.5}
            fill="var(--ink)"
            className="pointer-events-none"
          />

          {/* Far right: Live Q&A marker column */}
          <rect
            x={qaX}
            y={padY - 4}
            width={qaW}
            height={usableH + 8}
            rx={7}
            fill="var(--qa-soft)"
            stroke="var(--qa-line)"
            strokeWidth={1}
          />
          {questions.map((q) => {
            const qy = yForMs(q.askedAtMs);
            const selected = q.id === selectedQuestionId;
            return (
              <g
                key={q.id}
                className="cursor-pointer"
                onClick={() => onSelectQuestion(q)}
                onMouseEnter={() => setHoverLabel(`${fmtMs(q.askedAtMs)} · ${q.question}`)}
                onMouseLeave={() => setHoverLabel(null)}
              >
                <line
                  x1={talkX + talkW}
                  y1={qy}
                  x2={qaX + qaW / 2 - 5}
                  y2={qy}
                  stroke="var(--qa)"
                  strokeWidth={1.1}
                  strokeDasharray="2 2"
                  opacity={selected ? 1 : 0.6}
                />
                <circle
                  cx={qaX + qaW / 2}
                  cy={qy}
                  r={selected ? 5.5 : 4.2}
                  fill="var(--qa)"
                  stroke={selected ? "var(--ink)" : "var(--paper)"}
                  strokeWidth={selected ? 1.8 : 1.5}
                />
              </g>
            );
          })}
        </svg>
      </div>

      <div className="mt-1 h-4 truncate px-1 text-[11px] text-[var(--muted)] tabular-nums">
        {hoverLabel || ""}
      </div>
    </div>
  );
};
