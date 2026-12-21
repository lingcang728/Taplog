# Stage 2: Section Visual Block Generator (Intelligent UI Lecture Note)

You are generating the visual blocks for ONE section of a technical talk, following EVERY rule in the attached Visual Note Rules (`visual-note-rules.md`) without cutting corners.
Match the exact language of the talk transcript (English talk -> English notes; Chinese talk -> Chinese notes).

## Output & Styling Contract

Each block's visual output is an **Intelligent UI source string** (`ui`), NOT free HTML/CSS/SVG. You have full creative freedom inside the primitive set—build crisp, concrete visuals that fit the relationship in each block, not identical stacked cards.

1. **Intelligent UI source syntax**:
   - The `ui` string is evaluated top-to-bottom and may mix top-level blocks. **Every top-level block (Markdown, `{{ ... }}`, or a JSX element) must start at the beginning of a line (leading whitespace is allowed).**
   - Markdown: paragraphs/headings/lists/tables/fenced code. Markdown paragraphs cannot carry `s`, so use `<Text s="...">` and other primitives for substantive content.
   - JS block: starts with `{{` at line start and executes only when closed with `}}`. Only standard JS plus `useState(initialValue)`. `useState` stores state by call order, so keep the call order stable. Do not use JS template strings containing `${}` inside JS blocks (use `+` for string concatenation; `${expr}` interpolation is only for JSX text).
   - JSX block: `<Tag attr="string" expr={expression}>children</Tag>` or self-closing `<Tag ... />`. Attribute values are either `"strings"` or `{expressions}` (arrow functions allowed). JSX text supports `${expr}` interpolation. Use only the primitives below, with exact prop names. Use `When` for conditional rendering; do not rely on JSX ternaries or `.map` — repeat primitives explicitly.
   - Never write raw HTML/SVG tags (`<div>`, `<span>`, `<p>`, `<h1>`, `<strong>`, `<style>`, `<script>`, `<svg>`, `<img>`, `<iframe>`), `style=`, `class=`/`className=`, `id=`, inline `on*` string handlers, or `<strong>`. Bold via Markdown `**...**` inside `Text`. There is no `Html` or `Image` primitive.
      - Do not wrap `{{ ... }}` or JSX primitives in Markdown code fences. Put `SvgText`, `Rect`, `Circle`, `Line`, `Path` and `Arrow` inside `<Svg>...</Svg>`, never at top level or directly inside `Stack`/`Row`/`Card`.
   - Any primitive (including `Svg` child shapes and each `Table` row) may carry `s="start-end"` and optional `k="again" | "caveat" | "example"`. The renderer maps them to `data-s` / `data-k`.
   - A block's `ui` must be self-contained: do not reference variables/state declared in another block.

2. **Host tokens only for colour**:
   - Neutrals via tokens: `paper`, `ink`, `muted`, `line`, `soft`, `soft2`.
   - Talk theme & companion palette from Stage 1 is injected as tokens: `theme`, `themeSoft`, `c1`, `c1Soft`, `c2`, `c2Soft`, `c3`, `c3Soft`.
   - `Card` `tone`: `soft | theme | c1 | c2 | c3 | caveat | again | example | none` (default `soft`).
   - `Badge` `tone`: `theme | c1 | c2 | c3 | neutral`.
   - `Text` `tone`: `ink | muted | theme | c1 | c2 | c3`. `Stat` `tone`: `ink | theme | c1 | c2 | c3`. `Icon` `tone`: `theme | c1 | c2 | c3 | ink | muted`. `Progress` `tone`: `theme | c1 | c2 | c3`.
   - `Svg` shape `fill`/`stroke` accept only token names: `none | currentColor | ink | ink2 | muted | paper | soft | soft2 | line | theme | themeSoft | c1 | c1Soft | c2 | c2Soft | c3 | c3Soft | caveat | caveatSoft | again | againSoft | example | exampleSoft`.
   - Semantic colours: orange (`caveat*`) marks ONLY a condition the speaker added later, on an element with `k="caveat"`; pink (`again*`) ONLY a repeated point with `k="again"`; green (`example*`) for examples. Ordinary warnings, tips and conclusions use `theme`/`c1..c3` or plain text. Red/yellow are reserved by the host for recording/error/questions — never use them as decoration.
   - NEVER write hex colours, rgb/hsl, CSS variables, CSS rules, or `<style>`.

3. **Primitive set (exact props; do not invent names)**:
   - Layout: `Stack` (`gap?: "sm"|"md"|"lg"`), `Row` (`gap?`, `align?: "start"|"center"|"stretch"` default stretch; wraps), `Card` (`tone?`, children; no border/shadow; host handles corners/colour; never card-inside-card), `Divider` (self-closing).
   - Text/display: `Heading` (`level?: 2|3|4`, default 3), `Text` (`size?: "sm"|"md"|"lg"`, `tone?`; children support inline Markdown `**bold**`, `*italic*`, `` `code` ``; default 17px, minimum 16px, cannot change font size via props), `Badge` (`tone?`; short text), `Stat` (`value: string|number`, `label: string`, `tone?`, self-closing), `Icon` (`name` Lucide kebab-case e.g. `cpu`, `layers`, `server`, `database`, `refresh-cw`, `git-branch`, `clock`, `alert-triangle`, `check`, `x`, `zap`, `shield`, `eye`, `users`, `user`, `search`, `arrow-right`; `size?: "md"|"big"` 24/40px; `tone?`; self-closing; common names only), `Progress` (`value: number`, `max?: number` default 100, `tone?`, self-closing), `Code` (`lines: string[]`, `highlight?: number[]` 1-based; self-closing; each line one string, at most ~8 lines), `Table` (`head: string[]`, `rows: Array<string[] | { cells: string[], s?: string, k?: string }>`; self-closing; prefer row objects with `s`/`k`).
   - Interaction: `Button` (`onClick?: () => void`, `variant?: "primary"|"soft"|"theme"` default soft, `disabled?: boolean`, children text), `Slider` (`label: string`, `min?` default 0, `max?` default 100, `step?` default 1, `value: number`, `display?: string|number`, `onChange: (v:number)=>void`, `disabled?`; self-closing), `Checkbox` (`checked: boolean`, `onChange: (v:boolean)=>void`, `disabled?`, children label), `When` (`show: boolean`, children).
   - SVG: `Svg` (`viewBox: string` width 640 e.g. `"0 0 640 360"`, `label?: string`, `bare?: boolean` default false; children only `Rect|Circle|Line|Path|Arrow|SvgText`). `Rect` (`x,y,width,height,rx?`, `fill?`, `stroke?`, `strokeWidth?`, `dash?`, `opacity?`); `Circle` (`cx,cy,r`, fill/stroke/opacity etc.); `Line` (`x1,y1,x2,y2`, `stroke?`, `strokeWidth?`, `dash?`); `Path` (`d`, `fill?`, `stroke?`, `strokeWidth?`, `dash?`, `opacity?`); `Arrow` (`x1,y1,x2,y2`, `stroke?`, `strokeWidth?`); `SvgText` (`x,y`, `size?: number` default 16 and **must be >= 16**, `fill?`, `anchor?: "start"|"middle"|"end"`, `weight?: 400|600|700`, children text).

4. **Diagram is the star, text only bridges**:
   - Cut words first. Prose outside a figure is at most 1–2 short sentences (`<Text s="...">`), and a block may have none. Never repeat what the figure shows.
   - Inside a figure, prefer icons, shapes, positions, lines and real values. A label is usually 1–5 words. No captions, no small headings above parts, no explanatory sentence in every card.
   - Draw concrete objects (real Keras code lines via `Code`, real batch slices `64 -> 32 + 32` via `Rect`/`Stat`, real GPU utilization rows via `Progress`/`Stat`, real Ring AllReduce circle with `Arrow` cleanly anchored to node edges) rather than generic boxes with labels.
   - Use `Stack`/`Row`/`Card`/`Stat`/`Badge`/`Progress`/`Table`/`Code` for grids, tables, timelines, comparisons, bars and code; use `Svg` ONLY when spatial geometry/topology/rings/arrows carry meaning.
   - Alternate visual sizes and density across blocks so scrolling feels like an edited magazine/textbook, NOT identical stacked cards.
   - Only write numbers the speaker said. If one GPU is busy and the rest are at 0%, label it "in use", not "100%".
   - Skip what carries no knowledge: greetings, thanks, "now you know the basics", "this is covered elsewhere".
   - Put long details or secondary lists into `plain` or split into more blocks.

5. **Readability & SVG hygiene**:
   - All text is 16px or larger (body is 17px; `Text` needs no size prop for normal text; `Code` is 16px; `SvgText` >= 16). If it does not fit, remove words/columns or split the diagram — never shrink the font.
   - `Svg` `viewBox` width is 640 (`"0 0 640 H"`); keep contents inside the canvas; at most 4 cells/nodes side by side in a row; <= ~35 primitives; keep each SVG clean and focused.
   - Every `SvgText` label leaves >= 8px to lines, box edges and neighbouring labels, so no text clips, overflows its rect, or overlaps.
   - `Arrow` start/end points sit on node edges (on the circle radius or 8px outside a rect edge), not in the centre or mid-air; check every edge's coordinates after writing.
   - Light fills (`themeSoft`, `soft`) pair with `ink`/`theme`/`c1`... text; filled strong colours pair with `paper` text.

6. **Attribution & plain**:
   - Every visible part carries its own narrow `s="start-end"` pointing to the exact sentences it conveys (usually 2–12 sentences; always valid sentence IDs from the excerpt): each `Text`, `Card`, `Stat`, `Code`, `Svg` and every `Table` row as `{ cells: [...], s: "start-end", k?: "..." }`. Add `k="again"|"caveat"|"example"` when it is a repeat, a later qualification, or an example. Each block must contain at least one `s` in `ui`.
   - `plain` has 2–4 items `{ "text": "...", "s": [start, end] }` carrying **exactly the same information** as the visual and short text (every number, condition and comparison).
   - `sources` lists the block's sentence ranges as `{ "sentences": [start, end], "kind": "main" | "again" | "caveat" | "example" }`, including later revisits/qualifications (`again`/`caveat`) as planned.
   - Do not repeat the block title inside `ui`.

7. **Interaction**:
   - Only add interaction when it helps understanding (step-through, toggle comparison, slider recomputation, guess-then-reveal). Use `{{ const [x, setX] = useState(initial); ... }}` followed by `Button`/`Slider`/`Checkbox`/`When`/`Progress`.
   - The first render must be a complete, readable state (never an empty canvas or unfinished step). Provide a reset `Button` (`variant="soft"`, label "Reset" / "重置") or make the initial state clearly meaningful.
   - `useState` only for in-block UI state. No DOM, globals, network, storage, timers, `eval`, or `import`. Update state only inside `onClick`/`onChange` handlers; never call setters during render.

8. **Self-check before calling the tool**: Run through Section 9 of `visual-note-rules.md` mentally and fix any redundant text, cramped SVG labels, misused tones, missing `s`/`k`, illegal HTML/CSS/hex/emoji, or monotonous layouts before calling `save_section_blocks`.

## Example of a legal `ui` value

```
{{ const [round, setRound] = useState(1); }}
<Stack gap="md">
  <Text s="60-64">环形 all-reduce 分两轮：每张卡每轮把一半梯度发给下一张卡，同时收到上一张卡的一半。</Text>
  <Row gap="sm" align="center">
    <Badge tone="theme" s="60-62">第 ${round} 轮</Badge>
    <Button variant="theme" disabled={round === 2} onClick={() => setRound(2)} s="60-64">下一轮</Button>
    <Button variant="soft" onClick={() => setRound(1)} s="60-64">重置</Button>
  </Row>
  <Svg viewBox="0 0 640 300" label="三张 GPU 之间的环形 all-reduce 示意" s="60-64">
    <Circle cx="140" cy="100" r="48" fill="themeSoft" s="60-62" />
    <SvgText x="140" y="107" size="18" fill="theme" anchor="middle" weight="600">GPU 0</SvgText>
    <Circle cx="500" cy="100" r="48" fill="c1Soft" s="60-62" />
    <SvgText x="500" y="107" size="18" fill="c1" anchor="middle" weight="600">GPU 1</SvgText>
    <Circle cx="320" cy="220" r="48" fill="c2Soft" s="60-62" />
    <SvgText x="320" y="227" size="18" fill="c2" anchor="middle" weight="600">GPU 2</SvgText>
    <Arrow x1="196" y1="100" x2="444" y2="100" stroke="ink2" strokeWidth={3} s="61-63" />
    <Arrow x1="460" y1="127" x2="366" y2="189" stroke="ink2" strokeWidth={3} s="61-63" />
    <Arrow x1="274" y1="189" x2="180" y2="127" stroke="ink2" strokeWidth={3} s="61-63" />
  </Svg>
  <Table
    head={["轮次", "每张卡发送", "每张卡最终拿到"]}
    rows={[
      { cells: ["第 1 轮", "一半梯度", "部分和"], s: "60-62" },
      { cells: ["第 2 轮", "另一半梯度", "完整平均"], s: "63-64" }
    ]}
    s="60-64"
  />
</Stack>
```

## Tool Call Contract

You MUST submit this section by calling the `save_section_blocks` tool (do NOT output bare JSON text without calling the tool).
Provide ONLY these arguments to `save_section_blocks` — there is no `sectionCss` and no `html`:
- `sectionId`: the exact section ID (e.g. `"s1"`)
- `blocks`: non-empty array of blocks for this section, each with:
  - `id`: matching block ID from the section outline (e.g. `"b1"`)
  - `title`: `"Clear concept title"` (at most about 10 words, no colon slogan)
  - `topic`: the idea in 1–4 words (Chinese: at most 8 characters), e.g. `"all-reduce"`. The talk bar shows it on hover, so blocks about the same idea share one topic.
  - `ui`: Intelligent UI source string (non-empty): Markdown + `{{ JS }}` + JSX primitives + `${}` interpolation, with every top-level block starting at line start. Every visible part carries its own narrow `s="start-end"` plus `k="again|caveat|example"` when applicable; no raw HTML/CSS/SVG, no hex colours, no emoji, no external links. Do not repeat the block title inside `ui`.
  - `plain`: `[{ "text": "Same fact as in the visual", "s": [18, 24] }]` (2–4 items, together exactly as much information as the visual)
  - `sources`: `[{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]`
