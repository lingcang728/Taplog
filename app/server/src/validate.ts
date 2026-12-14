import type { NoteBlock, SourceKind } from "./types.js";

const VALID_KINDS = new Set<SourceKind>(["main", "again", "caveat", "example"]);
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

export function validateBlock(
  block: Partial<NoteBlock> | null | undefined,
  validSentenceIds?: Set<number>
): string[] {
  const errors: string[] = [];
  if (!block || typeof block !== "object") return ["Block must be an object"];

  if (!block.id || typeof block.id !== "string") errors.push("Missing string id");
  if (!block.title || typeof block.title !== "string") errors.push("Missing string title");

  if (!Array.isArray(block.plain) || block.plain.length === 0) {
    errors.push("plain must be a non-empty array of bullet strings");
  } else if (block.plain.some((p) => typeof p !== "string" || !p.trim())) {
    errors.push("plain contains empty bullet string");
  }

  if (!Array.isArray(block.sources) || block.sources.length === 0) {
    errors.push("sources must be a non-empty array");
  } else {
    for (const src of block.sources) {
      if (!VALID_KINDS.has(src.kind)) {
        errors.push(`Invalid source kind: ${String(src.kind)}`);
      }
      if (!Array.isArray(src.sentences) || src.sentences.length !== 2) {
        errors.push("source.sentences must be [startId, endId]");
        continue;
      }
      const [s, e] = src.sentences;
      if (typeof s !== "number" || typeof e !== "number" || s > e) {
        errors.push(`Invalid sentence range [${s}, ${e}]`);
      } else if (validSentenceIds && (!validSentenceIds.has(s) || !validSentenceIds.has(e))) {
        errors.push(`Sentence ID out of range [${s}, ${e}]`);
      }
    }
  }

  const html = typeof block.html === "string" ? block.html : "";
  if (html) {
    if (/<script\b/i.test(html)) errors.push("Forbidden <script> tag");
    if (/<iframe\b|<object\b|<embed\b/i.test(html)) errors.push("Forbidden embedded tag");
    if (/\son[a-z]+\s*=/i.test(html)) errors.push("Forbidden inline on* event handler");
    const htmlNoXmlns = html.replace(
      /xmlns(?::[a-z]+)?\s*=\s*["']https?:\/\/www\.w3\.org\/[^"']*["']/gi,
      ""
    );
    if (/https?:\/\/|<img\b/i.test(htmlNoXmlns)) {
      errors.push("Forbidden external URL or <img> tag");
    }
    if (/box-shadow|drop-shadow/i.test(html)) errors.push("Forbidden shadow style");
    if (/border-left(?:-width)?\s*:\s*(?:[2-9]|\d{2,})px/i.test(html)) {
      errors.push("Forbidden thick left accent stripe (border-left >= 2px)");
    }
    if (EMOJI_RE.test(html)) errors.push("Forbidden emoji character");
    if (/<svg\b/i.test(html) && !/viewBox\s*=/i.test(html)) {
      errors.push("SVG must specify viewBox");
    }
  }

  return errors;
}

export function validateSectionCss(css: string | undefined): string[] {
  if (!css) return [];
  const errors: string[] = [];
  if (/box-shadow|drop-shadow/i.test(css)) errors.push("sectionCss contains forbidden shadow");
  if (/border-left(?:-width)?\s*:\s*(?:[2-9]|\d{2,})px/i.test(css)) {
    errors.push("sectionCss contains forbidden thick left accent stripe (border-left >= 2px)");
  }
  if (/url\s*\(\s*["']?https?:/i.test(css)) errors.push("sectionCss contains external url()");
  if (/(^|[\s,}])svg\s*\{[^}]*width\s*:\s*100%/i.test(css)) {
    errors.push("sectionCss must not set global svg { width: 100% } (breaks Lucide icons)");
  }
  return errors;
}
