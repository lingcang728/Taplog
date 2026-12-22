import { icons } from "lucide";

type Node = [string, Record<string, string | number>][];
const find = (name: string): Node | undefined =>
  (icons as unknown as Record<string, Node>)[name.split("-").filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join("")];

const inner = (node: Node) =>
  node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");

/** Icon markup for note HTML, where the model writes <i data-lucide="cpu">. */
export const iconSvg = (name: string, cls = ""): string => {
  const node = find(name);
  return node ? `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${inner(node)}</svg>` : "";
};

/** The strokes of an icon on its 24 × 24 grid, to be placed inside a drawing. */
export const iconInner = (name: string): string => inner(find(name) ?? []);

export const Icon = ({ n }: { n: string }) => (
  <svg className="i" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: inner(find(n) ?? []) }} />
);
