import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { compile } from "../../web/src/intelligent-ui/compiler.ts";
import { runtimeSource } from "../../web/src/intelligent-ui/runtime-source.ts";
import { tidy } from "../../web/src/intelligent-ui/primitives.tsx";
import { collectSpots } from "../../web/src/lib/note.ts";
import { advance, NoteStream } from "../../web/src/lib/stream.ts";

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
  assert.ok(out[1].p.y < 160 - 60 + 5, "above the head");
  assert.equal(out[2].p.y, 250);
  assert.ok(out[3].p.y >= 250 + 18);
  assert.equal(out[4].p.y, 250);
  assert.ok(Math.abs(out[5].p.x - 100) > 120 * 0.23 + 20);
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
