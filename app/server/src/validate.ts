import { plainText, type NoteBlock, type SourceKind } from "./types.js";

const VALID_KINDS = new Set<SourceKind>(["main", "again", "caveat", "example"]);
function checkRange(s: number, e: number, valid: Set<number> | undefined, where: string): string[] {
  if (!Number.isInteger(s) || !Number.isInteger(e) || s > e) return [`${where}: invalid sentence range [${s}, ${e}]`];
  if (valid && (!valid.has(s) || !valid.has(e))) return [`${where}: sentence ID out of range [${s}, ${e}]`];
  return [];
}

/** Looks the interface rules forbid (软件开发计划 §2.7). Shared by block HTML and section CSS. */
function styleErrors(css: string): string[] {
  const errors: string[] = [];
  if (/box-shadow|text-shadow|drop-shadow/i.test(css)) errors.push("Forbidden shadow");
  if (/gradient\s*\(/i.test(css)) errors.push("Forbidden gradient");
  if (/backdrop-filter/i.test(css)) errors.push("Forbidden glass effect");
  if (/text-transform\s*:\s*uppercase/i.test(css)) errors.push("Forbidden ALL-CAPS label (text-transform: uppercase)");
  if (/border-(?:left|inline-start)(?:-width)?\s*:\s*(?:[2-9]|\d{2,})px/i.test(css)) {
    errors.push("Forbidden left accent stripe");
  }
  const small = [...css.matchAll(/font-size\s*[:=]\s*["']?\s*([\d.]+)(px|rem|em)?/gi)]
    .filter((m) => Number(m[1]) * (m[2] && m[2] !== "px" ? 17 : 1) < 15.5)
    .map((m) => m[0]);
  if (small.length) errors.push(`Text smaller than 16px: ${[...new Set(small)].slice(0, 5).join(", ")}. Cut words instead of shrinking them`);
  return errors;
}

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
  } else if (block.plain.some((p) => !p || !plainText(p)?.trim())) {
    errors.push("plain contains an empty line");
  } else {
    for (const p of block.plain) {
      if (typeof p !== "string" && p.s) errors.push(...checkRange(p.s[0], p.s[1], validSentenceIds, "plain"));
    }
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
    errors.push(...styleErrors(html));
    const spans = [...html.matchAll(/data-s\s*=\s*["']([^"']*)["']/gi)];
    if (spans.length === 0) {
      errors.push('No data-s in html. Put data-s="start-end" on every paragraph, card, step and table row');
    }
    for (const m of spans) {
      const r = /^(\d+)(?:-(\d+))?$/.exec(m[1].trim());
      if (!r) errors.push(`Bad data-s value "${m[1]}" (use "210-218")`);
      else errors.push(...checkRange(Number(r[1]), Number(r[2] ?? r[1]), validSentenceIds, "data-s"));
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
  errors.push(...styleErrors(css).map((e) => `sectionCss: ${e}`));
  if (/url\s*\(\s*["']?https?:/i.test(css)) errors.push("sectionCss contains external url()");
  return errors;
}
