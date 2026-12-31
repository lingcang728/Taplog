import DOMPurify from "dompurify";
import type { NoteBlock, NoteDocument, PlainItem, SourceKind, TranscriptSentence } from "../types";
import { iconSvg } from "../ui/Icon";
import { smoothPath } from "./shape";
import { cornerInset } from "./tokens";

const SVG = "http://www.w3.org/2000/svg";

/** Cleans the model's HTML, puts real icons in, and gives SVG boxes the same corners as the page. */
const prepared = new Map<string, string>();
/** prepare, remembered: a note opened before, or warmed up from the list, is ready at once. */
export function prepare(html: string): string {
  const hit = prepared.get(html);
  if (hit !== undefined) return hit;
  const out = prepareNow(html);
  prepared.set(html, out);
  if (prepared.size > 600) prepared.delete(prepared.keys().next().value!);
  return out;
}

function prepareNow(html: string): string {
  const frag = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, svg: true, svgFilters: true },
    FORBID_TAGS: ["style", "img", "a", "form", "input", "button"],
    RETURN_DOM_FRAGMENT: true,
  })!;
  frag.querySelectorAll("[data-lucide]").forEach((el) => {
    const t = document.createElement("template");
    t.innerHTML = iconSvg(el.getAttribute("data-lucide")!, el.getAttribute("class") ?? "");
    el.replaceWith(t.content);
  });
  frag.querySelectorAll("svg rect").forEach((el) => {
    const n = (k: string) => Number(el.getAttribute(k) ?? 0);
    const rx = n("rx") || n("ry");
    const [w, h] = [n("width"), n("height")];
    if (!rx || !w || !h || (w === h && rx >= w / 2) || Math.min(w, h) < 14) return;
    const path = document.createElementNS(SVG, "path");
    for (const a of el.attributes) if (!["x", "y", "width", "height", "rx", "ry"].includes(a.name)) path.setAttribute(a.name, a.value);
    path.setAttribute("d", smoothPath(n("x"), n("y"), w, h, rx * cornerInset()));
    el.replaceWith(path);
  });
  // Long names such as ParameterServerStrategy may break between their words.
  const words = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
  const names: Text[] = [];
  while (words.nextNode()) {
    const t = words.currentNode as Text;
    if (/\w{16,}/.test(t.data) && !t.parentElement?.closest("svg, pre")) names.push(t);
  }
  for (const t of names)
    t.replaceWith(...t.data.split(/(?<=[a-z])(?=[A-Z])|(?<=_)/).flatMap((w, i) => (i ? [document.createElement("wbr"), w] : [w])));
  const box = document.createElement("div");
  box.append(frag);
  return box.innerHTML;
}

/** Rounds coloured boxes that the model left with square corners. */
export function roundCorners(body: HTMLElement): void {
  for (const el of body.querySelectorAll<HTMLElement>("div, p, li, span, ol, ul, dl, section")) {
    if (el.closest("svg, pre, td, th") || el.offsetHeight < 28) continue;
    const s = getComputedStyle(el);
    if (s.borderTopLeftRadius === "0px" && s.borderBottomRightRadius === "0px" && s.backgroundColor !== "rgba(0, 0, 0, 0)") el.style.borderRadius = "var(--r-note-box)";
  }
}

/** Splits off the styles a block brings along. */
export function takeStyles(html: string): { html: string; css: string } {
  let css = "";
  return { html: html.replace(/<style[^>]*>([\s\S]*?)<\/style>/gi, (_, c) => ((css += c), "")), css };
}

/** Keeps generated CSS inside one section or block. Circles stay circles. */
export const scopeCss = (root: string, css = "") =>
  // Inside @scope every selector already means "in here", so a leading ".sec-s1" would look for a section in a section.
  css && `@scope (${root}) { ${css.replaceAll(new RegExp(root.replace(/[.[\]"]/g, "\\$&") + "(?![\\w-])", "g"), ":scope").replace(/border-radius\s*:\s*50%/g, "border-radius: 50%; corner-shape: round")} }`;

/** A part of the note that can be heard: an element and where it is in the talk. */
export interface Spot {
  el: HTMLElement;
  block: string;
  section: string;
  start: number;
  end: number;
  kind: SourceKind;
  /** The idea this part is about, in a few words. */
  topic: string;
  /** True for the block's own sources, which the talk bar shows. */
  whole: boolean;
}

export function collectSpots(root: HTMLElement, note: NoteDocument, sentences: TranscriptSentence[]): Spot[] {
  const byId = new Map(sentences.map((s) => [s.id, s]));
  const spots: Spot[] = [];
  for (const b of note.blocks) {
    const el = root.querySelector<HTMLElement>(`[data-b="${b.id}"]`);
    if (!el) continue;
    const base = { block: b.id, section: b.section, topic: b.topic || b.title };
    for (const s of b.sources ?? []) {
      // The sentence numbers decide. A source nobody can place gets no line at all.
      const start = byId.get(s.sentences?.[0])?.startMs ?? s.startMs;
      const end = byId.get(s.sentences?.[1])?.endMs ?? s.endMs;
      if (start === undefined || end === undefined || end < start) continue;
      spots.push({ ...base, el, start, end, kind: s.kind, whole: true });
    }
    el.querySelectorAll<HTMLElement>("[data-s]").forEach((part) => {
      const [a, z] = part.dataset.s!.split("-").map(Number);
      const first = byId.get(a);
      const last = byId.get(z || a);
      if (!first || !last) return;
      const own = part.dataset.k as SourceKind | undefined;
      const from = b.sources.find((s) => a >= s.sentences[0] && a <= s.sentences[1]);
      spots.push({ ...base, el: part, start: first.startMs, end: last.endMs, kind: own ?? from?.kind ?? "main", whole: false });
    });
  }
  return spots;
}

/** The smallest part that covers a moment of the talk. */
export function spotAt(spots: Spot[], ms: number): Spot | undefined {
  return spots
    .filter((s) => ms >= s.start && ms < s.end)
    .sort((a, b) => Number(a.whole) - Number(b.whole) || a.end - a.start - (b.end - b.start))[0];
}

export const plain = (p: PlainItem) => (typeof p === "string" ? { text: p, s: undefined } : p);
export const isLate = (b: NoteBlock) => b.sources[0]?.kind === "caveat";
