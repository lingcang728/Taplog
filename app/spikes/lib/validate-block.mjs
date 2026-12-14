// Validates a generated note block against docs/project/软件开发计划.md §5.4 rules.

const VALID_KINDS = new Set(["main", "again", "caveat", "example"]);
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;

export function validateBlock(block, validSentenceIds) {
  const errors = [];
  if (!block || typeof block !== "object") return ["Block is not an object"];

  if (!block.id || typeof block.id !== "string") errors.push("Missing string id");
  if (!block.title || typeof block.title !== "string") errors.push("Missing string title");

  // Rule 4: plain must be non-empty array of non-empty strings
  if (!Array.isArray(block.plain) || block.plain.length === 0) {
    errors.push("plain must be a non-empty array");
  } else if (block.plain.some((p) => typeof p !== "string" || !p.trim())) {
    errors.push("plain contains empty item");
  }

  // Rule 3: sources sentence IDs must exist and start <= end
  if (!Array.isArray(block.sources) || block.sources.length === 0) {
    errors.push("sources must be a non-empty array");
  } else {
    for (const src of block.sources) {
      if (!VALID_KINDS.has(src.kind)) {
        errors.push(`Invalid source kind: ${src.kind}`);
      }
      if (!Array.isArray(src.sentences) || src.sentences.length !== 2) {
        errors.push(`source.sentences must be [startId, endId]`);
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

  // Rule 1, 2, 5: HTML/SVG checks (optional only when fallback text-only)
  const html = typeof block.html === "string" ? block.html : "";
  if (html) {
    if (/<script\b/i.test(html)) errors.push("Contains <script>");
    if (/<iframe\b|<object\b|<embed\b/i.test(html)) errors.push("Contains forbidden embedded tag");
    if (/\son[a-z]+\s*=/i.test(html)) errors.push("Contains inline event handler");
    const htmlWithoutXmlns = html.replace(/xmlns\s*=\s*["']https?:\/\/www\.w3\.org\/2000\/svg["']/gi, "");
    if (/https?:\/\/|<img\b/i.test(htmlWithoutXmlns)) errors.push("Contains external link or <img>");
    if (/box-shadow|drop-shadow/i.test(html)) errors.push("Contains banned shadow style");
    if (/border-left\s*:\s*[3-9]px/i.test(html)) errors.push("Contains banned thick left accent stripe");
    if (EMOJI_RE.test(html)) errors.push("Contains banned emoji");
    if (/<svg\b/i.test(html) && !/viewBox\s*=/i.test(html)) {
      errors.push("SVG missing viewBox");
    }
  }

  return errors;
}
