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
