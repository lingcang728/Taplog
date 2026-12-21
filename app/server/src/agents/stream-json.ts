/**
 * Extracts a string field from a JSON object that is still streaming in (e.g. a partial tool call's
 * `partialArgs`). Returns the decoded text received so far, or null when the field has not started
 * yet. This lets live note blocks be compiled and drawn while the model is still writing them.
 */
export function partialJsonStringField(raw: string, field: string): string | null {
  const key = JSON.stringify(field);
  let from = 0;
  while (from <= raw.length) {
    const at = raw.indexOf(key, from);
    if (at === -1) return null;
    let i = at + key.length;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] !== ":") {
      from = at + key.length;
      continue;
    }
    i++;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) return "";
    if (raw[i] !== '"') return null;
    i++;
    let out = "";
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === '"') return out;
      if (ch !== "\\") {
        out += ch;
        i++;
        continue;
      }
      if (i + 1 >= raw.length) return out;
      const esc = raw[i + 1];
      switch (esc) {
        case '"':
        case "\\":
        case "/":
          out += esc;
          i += 2;
          break;
        case "b":
          out += "\b";
          i += 2;
          break;
        case "f":
          out += "\f";
          i += 2;
          break;
        case "n":
          out += "\n";
          i += 2;
          break;
        case "r":
          out += "\r";
          i += 2;
          break;
        case "t":
          out += "\t";
          i += 2;
          break;
        case "u": {
          if (i + 6 > raw.length) return out;
          const code = Number.parseInt(raw.slice(i + 2, i + 6), 16);
          if (Number.isNaN(code)) return out;
          out += String.fromCharCode(code);
          i += 6;
          break;
        }
        default:
          out += esc;
          i += 2;
          break;
      }
    }
    return out;
  }
  return null;
}

interface DecodedJsonString {
  value: string;
  end: number;
  closed: boolean;
}

/** Decodes a JSON string literal starting at its opening quote, keeping whatever prefix is already there. */
function decodeJsonStringAt(raw: string, quote: number): DecodedJsonString | null {
  if (raw[quote] !== '"') return null;
  let i = quote + 1;
  let out = "";
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"') return { value: out, end: i + 1, closed: true };
    if (ch !== "\\") {
      out += ch;
      i++;
      continue;
    }
    if (i + 1 >= raw.length) return { value: out, end: raw.length, closed: false };
    const esc = raw[i + 1];
    switch (esc) {
      case '"':
      case "\\":
      case "/":
        out += esc;
        i += 2;
        break;
      case "b":
        out += "\b";
        i += 2;
        break;
      case "f":
        out += "\f";
        i += 2;
        break;
      case "n":
        out += "\n";
        i += 2;
        break;
      case "r":
        out += "\r";
        i += 2;
        break;
      case "t":
        out += "\t";
        i += 2;
        break;
      case "u": {
        if (i + 6 > raw.length) return { value: out, end: raw.length, closed: false };
        const code = Number.parseInt(raw.slice(i + 2, i + 6), 16);
        if (Number.isNaN(code)) return { value: out, end: raw.length, closed: false };
        out += String.fromCharCode(code);
        i += 6;
        break;
      }
      default:
        out += esc;
        i += 2;
        break;
    }
  }
  return { value: out, end: raw.length, closed: false };
}

export interface PartialJsonStringField {
  /** Index of the `"field"` key in `raw`. */
  keyIndex: number;
  value: string;
  closed: boolean;
  /** Index just past the closing quote (or the end of `raw` while it is still streaming). */
  next: number;
}

/** Every string field named `field` in a partial JSON document, in order (e.g. each block's `ui`). */
export function partialJsonStringFields(raw: string, field: string): PartialJsonStringField[] {
  const out: PartialJsonStringField[] = [];
  const key = JSON.stringify(field);
  let from = 0;
  while (from <= raw.length) {
    const at = raw.indexOf(key, from);
    if (at === -1) break;
    let i = at + key.length;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] !== ":") {
      from = at + key.length;
      continue;
    }
    i++;
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (raw[i] !== '"') {
      from = at + key.length;
      continue;
    }
    const parsed = decodeJsonStringAt(raw, i);
    if (!parsed) break;
    out.push({ keyIndex: at, value: parsed.value, closed: parsed.closed, next: parsed.end });
    from = parsed.end;
  }
  return out;
}

/** The last occurrence of a string field before `before` (e.g. a block's own id/title before its ui). */
export function lastJsonStringFieldBefore(raw: string, field: string, before: number): string | null {
  const fields = partialJsonStringFields(raw.slice(0, before), field);
  return fields.length ? fields[fields.length - 1].value : null;
}
