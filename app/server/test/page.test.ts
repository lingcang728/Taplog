import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { compile } from "../../web/src/intelligent-ui/compiler.ts";
import { runtimeSource } from "../../web/src/intelligent-ui/runtime-source.ts";
import { tidy, Tree } from "../../web/src/intelligent-ui/primitives.tsx";
import { looks } from "../../web/src/intelligent-ui/people.tsx";
import { collectSpots } from "../../web/src/lib/note.ts";
import { advance, NoteStream } from "../../web/src/lib/stream.ts";

// React is the page's, not the server's.
const web = createRequire(new URL("../../web/package.json", import.meta.url));
const React = web("react");
(globalThis as any).React = React;
const { createElement } = React;
const { renderToStaticMarkup } = web("react-dom/server");

/** Runs programs in the real sandbox runtime, without a browser. */
function sandbox() {
  const out: any[] = [];
  let listen: (e: any) => void = () => {};
  const w: any = { parent: { postMessage: (m: any) => out.push(JSON.parse(JSON.stringify(m))) }, addEventListener: (_: string, f: any) => (listen = f), setTimeout: (f: any) => (f(), 0), Promise, queueMicrotask, __name: (f: any) => f };
  w.window = w;
  vm.runInNewContext(runtimeSource, w);
  return (ui: string) => {
    out.length = 0;
    const code = compile(ui).code;
    listen({ source: w.parent, data: { type: "program", code } });
    const err = out.find((m) => m.type === "runtime-error");
    assert.ok(!err, err?.message);
    const answer = out.findLast((m) => m.type === "tree");
    assert.ok(answer, "every program is answered, or the page waits for ever");
    return answer.tree;
  };
}
const flat = (n: any): any[] => (typeof n === "string" ? [] : [n, ...n.c.flatMap(flat)]);
const words = (n: any): string => (typeof n === "string" ? n : n.c.map(words).join(""));

const ui = `{{ const [open, setOpen] = useState(false); }}
<Card s="1-2">
  <Text>A set {like this} and {{more}}</Text>
  <Button onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button>
  <Table head={["a", "b"]} rows={[["1", "2"], ["3", "4"]]} />
</Card>`;

test("an expression in plain JSX braces is worked out, other braces stay text", () => {
  const all = flat(sandbox()(ui));
  assert.equal(words(all.find((n) => n.t === "Button")), "Show");
  assert.match(words(all.find((n) => n.t === "Text")), /A set \{like this\}/);
});

test("whatever is already on the page keeps its name while the rest is written", () => {
  const run = sandbox();
  let before: any[] = [];
  let rows = 0;
  // Cut where the page cuts: see `advance`.
  for (let i = advance(ui, 0, 1).pos, from = 0; i > from; from = i, i = advance(ui, i, 1).pos) {
    const tree = run(ui.slice(0, i));
    if (!tree) continue;
    const now = flat(tree);
    before.forEach((o) => assert.equal(now.find((n) => n.v === o.v)?.t, o.t, `at ${i}`));
    assert.doesNotMatch(words(tree), /open \?/, `at ${i}`);
    assert.doesNotMatch(words(tree), /<$/, `at ${i}`);
    const n = now.find((x) => x.t === "Table")?.p.rows?.length ?? 0;
    assert.ok(n >= rows);
    [rows, before] = [n, now];
  }
  assert.equal(rows, 2);
});

function clock() {
  let t = 0;
  let next: (() => void) | null = null;
  return { now: () => t, frame: (f: () => void) => void (next = f), still: () => false, tick: () => { t += 16; const f = next; next = null; f?.(); return !!f; } };
}
const draft = (id: string) => ({ id, sectionId: "s1", sectionTitle: "S", title: id, sources: [], before: 0 });

test("words come evenly and a later block waits for the one before it", () => {
  const c = clock();
  const s = new NoteStream(c);
  const steps: number[] = [];
  s.open(draft("a"));
  s.open(draft("b"));
  s.push("b", "later ".repeat(20));
  s.push("a", "word ".repeat(80));
  s.commit("a");
  s.commit("b");
  let last = 0;
  while (s.text("a") !== undefined) {
    assert.equal(s.text("b"), "", "b has not started");
    assert.equal(s.items()[1].queued, true);
    c.tick();
    const n = s.text("a")?.length;
    if (n !== undefined) steps.push(n - last), (last = n);
  }
  assert.ok(steps.length > 20 && Math.max(...steps) <= 40, `largest step ${Math.max(...steps)} in ${steps.length} frames`);
  for (let i = 0; i < 400 && s.items().length; i++) c.tick();
  assert.equal(s.items().length, 0);
});

test("a tag is never shown half written", () => {
  const text = '<Card s="1-2"><Text>Hello</Text></Card>';
  for (let pos = 0; pos < text.length; ) {
    const r = advance(text, pos, 3);
    assert.ok(r.pos > pos);
    pos = r.pos;
    const shown = text.slice(0, pos);
    assert.ok(shown.lastIndexOf("<") <= shown.lastIndexOf(">"), shown);
  }
  assert.equal(advance('<Card s="1', 0, 50).pos, 0);
});

test("a source that cannot be placed gets no line instead of one at the start", () => {
  const el = { querySelectorAll: () => [{ dataset: { s: "7-9" } }, { dataset: { s: "2" } }] };
  const note: any = { blocks: [{ id: "b1", section: "s1", title: "x", sources: [{ sentences: [1, 2], kind: "main" }, { sentences: [7, 9], kind: "again" }] }] };
  const said: any = [{ id: 1, startMs: 1000, endMs: 2000, text: "" }, { id: 2, startMs: 2000, endMs: 3000, text: "" }];
  const spots = collectSpots({ querySelector: () => el } as any, note, said);
  assert.deepEqual(spots.map((s) => [s.start, s.end, s.whole]), [[1000, 3000, true], [2000, 3000, false]]);
});

test("labels leave faces free and do not lie on each other", () => {
  const node = (t: string, p: any, ...c: any[]) => ({ t, p, c, v: "" });
  const out: any[] = tidy([
    node("Person", { x: 100, y: 160, size: 120 }),
    node("SvgText", { x: 100, y: 130, size: 18, anchor: "middle" }, "在脸上"),
    node("SvgText", { x: 100, y: 250, size: 18, anchor: "middle" }, "得不到"),
    node("SvgText", { x: 100, y: 250, size: 18, anchor: "middle" }, "被夸"),
    node("SvgText", { x: 400, y: 250, size: 18 }, "Far away"),
    node("Icon", { x: 104, y: 128, size: 40 }),
  ]);
  const label = (text: string) => out.find((k) => k.c[0] === text).p;
  assert.ok(label("在脸上").y < 160 - 60 + 5, "above the head");
  assert.equal(label("得不到").y, 250);
  assert.ok(label("被夸").y >= 250 + 18);
  assert.equal(label("Far away").y, 250);
  assert.ok(Math.abs(out.find((k) => k.t === "Icon").p.x - 100) > 120 * 0.16 + 20);
  assert.equal(out.at(-1).t, "SvgText", "labels are drawn last");
});

test("labels move off bars, icons and the ground, and fit the box they are in", () => {
  const node = (t: string, p: any, ...c: any[]) => ({ t, p, c, v: "" });
  const find = (list: any[], text: string) => list.find((k) => k.c[0] === text).p;
  const bars = tidy([
    ...[0, 1, 2, 3].map((i) => node("Rect", { x: 40 + i * 30, y: 60, width: 22, height: 120, fill: "theme" })),
    node("SvgText", { x: 95, y: 165, size: 18, anchor: "middle" }, "上线那几周"),
  ]);
  const under = find(bars, "上线那几周");
  assert.ok(under.y - 18 * 0.86 >= 180 || under.y + 4 <= 60, `clear of the bars, at ${under.y}`);

  const ground = tidy([node("Line", { x1: 20, y1: 200, x2: 600, y2: 200, stroke: "line" }), node("SvgText", { x: 300, y: 205, size: 18, anchor: "middle" }, "未读的客户邮件")]);
  assert.ok(find(ground, "未读的客户邮件").y - 18 * 0.86 >= 202 || find(ground, "未读的客户邮件").y + 4 <= 198);

  const tight = find(tidy([node("Rect", { x: 100, y: 40, width: 120, height: 70, fill: "c1Soft" }), node("SvgText", { x: 110, y: 80, size: 18 }, "做饭 · 陪未婚妻散步")]), "做饭 · 陪未婚妻散步");
  assert.ok(tight.rows?.length === 2 || tight.size < 18, "broken into lines or smaller");
  assert.ok(tight.x >= 106, "inside the box on the left as well");

  const byIcon = find(tidy([node("Rect", { x: 100, y: 40, width: 118, height: 60, fill: "c1Soft" }), node("Icon", { x: 128, y: 70, size: 30 }), node("SvgText", { x: 150, y: 70, size: 18, weight: 600 }, "Users who stay")]), "Users who stay");
  const wide = Math.max(...(byIcon.rows ?? ["Users who stay"]).map((t: string) => t.length)) * byIcon.size * 0.6;
  const from = byIcon.x - (byIcon.anchor === "middle" ? wide / 2 : 0);
  assert.ok(from >= 143 && from + wide <= 218, "between the icon and the edge");

  const windowed = tidy([node("Frame", { x: 100, y: 40, width: 200, height: 140, title: "Product" }), node("SvgText", { x: 120, y: 70, size: 18 }, "Fix shipped")]);
  assert.ok(find(windowed, "Fix shipped").y - 18 * 0.86 >= 76, "below the title bar");

  const fits = find(tidy([node("Rect", { x: 100, y: 40, width: 160, height: 60, fill: "c1Soft" }), node("Icon", { x: 124, y: 70, size: 28 }), node("SvgText", { x: 150, y: 76, size: 18 }, "来信")]), "来信");
  assert.deepEqual([fits.x, fits.y, fits.rows], [150, 76, undefined], "a label that was right stays where it was");
});

test("the same person looks the same everywhere, different people differ", () => {
  assert.deepEqual(looks({ who: "founder", mood: "sad" }), looks({ who: "founder", tone: "c2" }));
  const kinds = new Set(["founder", "wife", "customer", "teacher", "nurse", "driver"].map((who) => JSON.stringify(looks({ who }))));
  assert.equal(kinds.size, 6);
  assert.equal(looks({ who: "founder", hair: "bun" }).hair, "bun");
  const node = (p: any) => ({ t: "Person", p, c: [], v: "" });
  const [a, b, again]: any[] = tidy([node({ who: "a", hair: "bob", tone: "c1" }), node({ who: "b", hair: "bob", tone: "c1" }), node({ who: "b", tone: "c1" })] as any);
  assert.notEqual(a.p.hair, b.p.hair);
  assert.notEqual(a.p.tone, b.p.tone);
  assert.deepEqual([again.p.hair, again.p.tone], [b.p.hair, b.p.tone], "the same person again keeps hair and clothes");
});

test("an expression inside a quoted value is worked out and keeps its type", () => {
  const tree = sandbox()('{{ const [n, setN] = useState(2); }}\n<Svg s="1-1"><Person x="${100 - n * 20}" tone="${n > 1 ? `c1` : `c2`}" /><Line dash="${n > 5 ? `6 8` : undefined}" /></Svg>\n<Slider display="${n * 10}%" value={n} label="plain $5" />');
  const all = flat(tree);
  const of = (t: string) => all.find((x) => x.t === t).p;
  assert.deepEqual([of("Person").x, of("Person").tone], [60, "c1"]);
  assert.ok(!("dash" in of("Line")));
  assert.deepEqual([of("Slider").display, of("Slider").label], ["20%", "plain $5"]);
});

test("a condition inside a drawing shows its shapes or nothing", () => {
  const node = (t: string, p: any, ...c: any[]) => ({ t, p, c, v: "" });
  const kids = [node("When", { show: true }, node("Icon", { name: "zap" }), node("When", { show: false }, node("Line", {}))), node("When", { show: false }, node("Rect", {}))];
  assert.deepEqual(tidy(kids as any).map((k: any) => k.t), ["Icon"]);
});

test("the words shown while waiting follow what the server really does", async () => {
  // The words are picked by the language of the page, which is read from the browser.
  Object.assign(globalThis, { location: { search: "", href: "http://localhost/" }, localStorage: { getItem: () => null, setItem() {} }, document: { documentElement: {} } });
  const { stepText } = await import("../../web/src/lib/progress.ts");
  const of = (p: any, w: any = {}) => stepText(p, w);
  const asr = { step: "asr", done: 0, total: 60000 };
  const texts = [of(asr, { hear: "cut" }), of(asr, { hear: "listen" }), of({ ...asr, done: 15000 }), of({ step: "plan" }, { agent: "asked" }), of({ step: "plan" }, { agent: "writing" }), of({ step: "sections", done: 1, total: 4 }, { agent: "asked" }), of({ step: "sections", done: 1, total: 4 }, { agent: "writing" })];
  assert.ok(texts.every(Boolean));
  assert.equal(new Set(texts).size, texts.length, "each step says something of its own");
  assert.equal(of(undefined), null, "nothing going on, nothing said");
});

test("an arrow between two cards is an arrow of its own, not a scrap of a drawing", () => {
  const node = (t: string, p: any, ...c: any[]) => ({ t, p, c, v: "" });
  const html = (v: any) => renderToStaticMarkup(createElement(Tree, { v, fire: () => {} } as any));
  const row = html(node("Row", {}, node("Card", {}, "A"), node("Arrow", { x1: 0, y1: 0, x2: 40, y2: 0, s: "3-4" }), node("Card", {}, "B")));
  assert.match(row, /iu-icon/);
  assert.doesNotMatch(row, /iu-figure/);
  assert.match(html(node("Stack", {}, node("Rect", { x: 10, y: 10, width: 50, height: 20 }))), /iu-figure is-bare/, "other loose parts are drawn like any drawing");
});

test("a person can carry things the note draws itself", () => {
  const node = (t: string, p: any, ...c: any[]) => ({ t, p, c, v: "" });
  const html = renderToStaticMarkup(createElement(Tree, { v: node("Svg", {}, node("Person", { x: 100, y: 100, who: "cook", pose: "stand", arms: "hold", hat: "chef", holding: "utensils" }, node("Path", { d: "M0,0 L9,9", stroke: "hair-1" }))), fire: () => {} } as any));
  assert.match(html, /M0,0 L9,9/);
  assert.match(html, /var\(--hair-1\)/);
});

test("sandbox stops infinite render-time state loops instead of freezing the tab", async () => {
  const out: any[] = [];
  let listen: (e: any) => void = () => {};
  const w: any = {
    parent: { postMessage: (m: any) => out.push(JSON.parse(JSON.stringify(m))) },
    addEventListener: (_: string, f: any) => (listen = f),
    setTimeout,
    Promise,
    queueMicrotask,
    __name: (f: any) => f,
  };
  w.window = w;
  vm.runInNewContext(runtimeSource, w);
  const code = compile(`{{ const [n, setN] = useState(0); setN(n + 1); }}\n<Text>{n}</Text>`).code;
  listen({ source: w.parent, data: { type: "program", code } });
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(out.some((m) => m.type === "runtime-error" && /Too many state updates/.test(m.message)));
});
