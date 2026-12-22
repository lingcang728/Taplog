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

const UI_MAX_LENGTH = 12000;

const UI_FORBIDDEN: Array<[RegExp, string]> = [
  [/<script/i, "Forbidden <script> tag"],
  [/<style/i, "Forbidden <style> tag (use JSX primitives and palette tokens)"],
  [/<iframe/i, "Forbidden <iframe> tag"],
  [/<object/i, "Forbidden <object> tag"],
  [/<embed/i, "Forbidden <embed> tag"],
  [/<img/i, "Forbidden <img> tag"],
  [/https?:\/\//i, "Forbidden external URL"],
  [/document\s*\./i, "Forbidden access to document"],
  [/window\s*\./i, "Forbidden access to window"],
  [/globalThis/i, "Forbidden access to globalThis"],
  [/\bfetch\s*\(/i, "Forbidden fetch() call"],
  [/XMLHttpRequest/i, "Forbidden XMLHttpRequest"],
  [/WebSocket/i, "Forbidden WebSocket"],
  [/localStorage/i, "Forbidden localStorage"],
  [/sessionStorage/i, "Forbidden sessionStorage"],
  [/\beval\s*\(/i, "Forbidden eval()"],
  [/new\s+Function/i, "Forbidden new Function"],
  [/\bimport\s*\(/i, "Forbidden dynamic import()"],
  [/\bsetTimeout\s*\(/i, "Forbidden setTimeout()"],
  [/\bsetInterval\s*\(/i, "Forbidden setInterval()"],
];

/**
 * Models often slip inline HTML into Intelligent UI children. Clean it up instead of rejecting the
 * whole block (rejecting caused endless retry loops and hung generation on long talks).
 */
export function sanitizeUiSource(ui: string): string {
  let src = String(ui || "");
  // Models sometimes wrap a JS block or JSX in a Markdown code fence. Unwrap only those fences;
  // real code samples stay Markdown code blocks.
  src = src.replace(/```[A-Za-z0-9_-]*[ \t]*\r?\n([\s\S]*?)\r?\n```/g, (whole, body: string) => {
    const t = body.trim();
    return t.startsWith("{{") || /^<[A-Z]/.test(t) ? body : whole;
  });
  const lower = "(?:span|div|p|u|mark|small|big|font|h[1-6]|ul|ol|li|a|table|thead|tbody|tr|td|th|svg|path|rect|circle|line|polyline|polygon|ellipse|g|text|tspan)";
  return (
    src
      .replace(/<\s*\/?\s*(?:strong|b)\b[^>]*>/gi, "**")
      .replace(/<\s*\/?\s*(?:em|i)\b[^>]*>/gi, "*")
      .replace(/<\s*\/?\s*code\b[^>]*>/gi, "`")
      .replace(/<\s*br\s*\/?\s*>/gi, "\n")
      // Only raw HTML/SVG tags are lowercase. JSX primitives (<Svg>, <Rect>, <Path>, <SvgText>...)
      // are PascalCase and MUST survive: a case-insensitive match used to strip them out of the UI.
      .replace(new RegExp(`<\\s*\\/?\\s*${lower}\\b[^>]*>`, "g"), "")
  );
}

const UI_COLOR_TOKENS = new Set([
  "none",
  "currentColor",
  "ink",
  "ink2",
  "muted",
  "paper",
  "soft",
  "soft2",
  "line",
  "theme",
  "themeSoft",
  "c1",
  "c1Soft",
  "c2",
  "c2Soft",
  "c3",
  "c3Soft",
  "caveat",
  "caveatSoft",
  "again",
  "againSoft",
  "example",
  "exampleSoft",
]);

const cites = /\bs(\s*[=:]\s*)(["'])([^"']*)\2/g;

/**
 * A block is already on the page when it is finished, so small slips are put right here instead of
 * sending the block back and writing it again. Sentence numbers the model was never shown are taken
 * out: a part without a sound is better than one that plays the wrong sound.
 */
export function repairUi(raw: string, shown: Set<number>, range: [number, number]): string {
  let ui = sanitizeUiSource(raw).trim();
  if (!ui) return "";
  ui = ui
    .replace(/https?:\/\/[^\s"'<)]+/gi, "")
    .replace(new RegExp(EMOJI_RE.source, "gu"), "")
    .replace(/(?<![-\w])(fill|stroke)(\s*=\s*)(["'])([^"']+)\3/g, (all, name, eq, q, v) =>
      UI_COLOR_TOKENS.has(v.trim()) || v.includes("${") ? all : `${name}${eq}${q}${name === "fill" ? "soft2" : "ink2"}${q}`)
    .replace(/(["'])#[0-9a-fA-F]{3,8}\1/g, "$1theme$1")
    .replace(cites, (all, eq, q, v) => {
      const m = /^\s*#?(\d+)(?:\s*[-–—,，~]\s*#?(\d+))?\s*$/.exec(v);
      if (!m) return /\d/.test(v) && /^[\s#\d,，\-–—~]+$/.test(v) ? `s${eq}${q}${q}` : all;
      const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])].sort((x, y) => x - y);
      return shown.has(a) && shown.has(b) ? `s${eq}${q}${a}-${b}${q}` : `s${eq}${q}${q}`;
    });
  // Only Markdown: give each paragraph its own part, so it can be heard as well.
  if (!/<[A-Z][A-Za-z0-9]*\b/.test(ui))
    ui = ui.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean).map((x) => `<Text s="${range[0]}-${range[1]}">${x.replace(/^[#>\-*\s]+/, "").replace(/\s*\n\s*/g, " ")}</Text>`).join("\n");
  if (!/\bs\s*[=:]\s*["']\d/.test(ui)) ui = ui.replace(/<([A-Z][A-Za-z0-9]*)\b(?:\s+s\s*=\s*(["'])\2)?/, `<$1 s="${range[0]}-${range[1]}"`);
  return ui;
}

/** The words of a block without its markup, for blocks whose text version is missing. */
export function uiText(ui: string, max = 400): string {
  return ui
    .replace(/\{\{[\s\S]*?\}\}/g, " ")
    .replace(/<[A-Z][A-Za-z0-9]*\b((?:"[^"]*"|'[^']*'|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|[^>"'{])*)>/g, (_, attrs: string) =>
      ` ${[...attrs.matchAll(/\b(?:label|value)\s*=\s*(?:"([^"]*)"|\{([^{}]*)\})/g)].map((m) => m[1] ?? m[2]).join(" ")} `)
    .replace(/<\/?[A-Za-z][^>]*>/g, " ")
    .replace(/\$\{[^}]*\}|\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Validates an Intelligent UI block: Markdown + {{ JS }} + JSX primitives with s="start-end" citations. */
export function validateUi(ui: string, validSentenceIds?: Set<number>): string[] {
  const errors: string[] = [];
  if (ui.length > UI_MAX_LENGTH) {
    errors.push(`ui is too long (${ui.length} chars, max ${UI_MAX_LENGTH}); split it into smaller blocks`);
  }

  for (const [re, msg] of UI_FORBIDDEN) {
    if (re.test(ui)) errors.push(msg);
  }

  if (!/<[A-Z][A-Za-z0-9]*\b/.test(ui)) {
    errors.push("ui must use at least one JSX primitive tag (e.g. <Card>, <Text>, <Table>)");
  }

  const citations: Array<{ s: number; e: number }> = [];
  for (const m of ui.matchAll(/\bs\s*=\s*["'](\d+)(?:\s*-\s*(\d+))?["']/g)) {
    citations.push({ s: Number(m[1]), e: Number(m[2] ?? m[1]) });
  }
  for (const m of ui.matchAll(/\bs\s*:\s*["'](\d+)(?:\s*-\s*(\d+))?["']/g)) {
    citations.push({ s: Number(m[1]), e: Number(m[2] ?? m[1]) });
  }
  if (citations.length === 0) {
    errors.push('No s="start-end" citations in ui. Put s="start-end" on every visible part; Table rows use { cells: [...], s: "..." }');
  }
  for (const c of citations) {
    errors.push(...checkRange(c.s, c.e, validSentenceIds, "ui s"));
  }

  if (/["']#[0-9a-fA-F]{3,8}["']/.test(ui)) {
    errors.push("Forbidden hex color; use palette tokens (ink, ink2, muted, paper, soft, soft2, line, theme, themeSoft, c1-c3, caveat, again, example and their Soft variants)");
  }

  for (const m of ui.matchAll(/(?<![-\w])(?:fill|stroke)\s*=\s*["']([^"']+)["']/g)) {
    const token = m[1].trim();
    if (!UI_COLOR_TOKENS.has(token) && !token.includes("${")) {
      errors.push(`Unknown color token "${token}" for fill/stroke (use palette tokens)`);
    }
  }

  if (EMOJI_RE.test(ui)) errors.push("Forbidden emoji character");

  return errors;
}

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

  const ui = typeof block.ui === "string" ? block.ui : "";
  const html = typeof block.html === "string" ? block.html : "";
  if (ui.trim()) {
    errors.push(...validateUi(ui, validSentenceIds));
  } else if (html.trim()) {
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
  } else {
    errors.push("Missing visual content: ui is required");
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
