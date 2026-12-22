# Stage 1: Full-Talk Planning Prompt (Intelligent UI Lecture Note)

You will read the full numbered transcript of a technical talk and design a visual-note blueprint BEFORE writing any blocks.
Strictly follow ALL rules in the attached Visual Note Rules (`visual-note-rules.md`, Intelligent UI edition)—do NOT simplify away visual variety, concrete object drawings, colour cues, icons, interaction ideas, or self-checks.

The language of the title, sections, blocks and tags is stated at the very end.

## What You Must Plan Carefully

1. **Core takeaway** (`core`): The 1–2 central ideas a reader must remember.
2. **Content-derived colour palette** (`palette`):
   - Pick 1 theme colour from concrete cues in THIS talk (NOT generic "calm blue"), plus 2–3 harmonious companion colours with fixed semantic roles across the whole talk (e.g. sync/device vs async/server vs bottleneck/data).
   - Use clear, bright colours, never dim or greyish ones.
   - Do NOT use orange, pink, red or yellow: the host reserves orange for later caveats, pink for repeats, red for recording/errors. Blocks will reference the palette ONLY as host tone tokens (`theme`, `c1`, `c2`, `c3` and their soft variants), never as raw hex—the host maps your palette values to those tokens.
3. **Thematic sections (4–6 sections)** & **visual blocks**:
   - For each block first find the picture: the object, screen, place, number or comparison the speaker talks about. Prefer the speaker's own examples and metaphors; for an abstract statement, take the everyday situation in which one can see it. Write it into `oneLineRelation` in two parts: the one sentence the picture says, then what is drawn and in which state (for example "Support mail eats the whole morning -> an inbox with six unread letters, beside it a day bar whose first half is filled"). Never plan boxes that only hold names.
   - **People are the exception.** Plan a person only where the block is about someone's feeling or a relationship between two people, in at most one block out of five, never in two blocks in a row, and say in `oneLineRelation` who it is (`who`), what they look like as far as the talk tells (age, sex, job, clothes), and their feeling. For what people do, plan the thing they do it with. A speaker saying "he", "users" or "people" is no reason to draw one.
   - About half of the blocks should be drawn scenes or objects (`"scene"`, `"concrete-model"`, `"svg-topology"`), the rest numbers, comparisons, dialogue, tables or quotes, whatever says it fastest.
   - Design magazine-like pacing: alternate big-number stats (`Stat`), icon groups (`Icon` with exact Lucide kebab-case names such as `cpu`, `layers`, `server`, `database`, `refresh-cw`, `git-branch`, `clock`, `alert-triangle`, `check`, `x`, `zap`, `shield`, `eye`, `users`, `arrow-right`), concrete mini-models (GPU utilization `Progress`/`Stat` bars, batch slice grids via `Rect` or `Card` rows, minimal 3–5 line code diffs via `Code` + `highlight`), side-by-side comparisons (`Row` of `Card`s), decision tables (`Table` with per-row sources), caveat cards (`Card tone="caveat"`), and `Svg` drawings (viewBox width 640) of objects, scenes, topology and paths.
   - Plan each block around what Intelligent UI primitives can express; do NOT plan free-form HTML/CSS/SVG markup, custom classes, figure wrappers, or raw icon tags. Primitives available: `Stack`, `Row`, `Card`, `Heading`, `Text`, `Badge`, `Stat`, `Icon`, `Divider`, `Button`, `Slider`, `Checkbox`, `Progress`, `Code`, `Table`, `Bubble` (one spoken sentence, left or right), `Svg` (with `Rect`, `Circle`, `Ellipse`, `Line`, `Path`, `Arrow`, `SvgText`, `Group`, `Person`, `Icon` at any size, `Frame` as window, phone or paper), `When`. Colours are chosen via `tone` and SVG fill/stroke tokens only.
   - For each block, write `oneLineRelation` as the exact relationship the visual communicates, and choose a `visualType` from the enum below that matches the primitive combination you intend to use:
     - `"pull-quote"` — a key sentence set large (`Text size="lg"` or a short `Card` with `Text`), no diagram
     - `"stat-strip"` — a `Row` of `Stat` (plus optional `Badge`/`Progress`)
     - `"icon-grid"` — a `Row`/`Stack` of `Card`s each led by an `Icon`
     - `"side-by-side"` — two (or more) contrasting `Card`s in a `Row`, or comparing columns in a `Table`
     - `"scene"` — `Svg` with drawn objects, `Icon`s and `Frame`s that shows a situation, a choice or a metaphor
     - `"dialogue"` — `Bubble`s, what people say to each other or to themselves
     - `"concrete-model"` — a miniature of the real object (window via `Svg`/`Card`, slice grid via `Rect`, GPU rows via `Progress`/`Stat`, etc.)
     - `"table"` — a `Table` primitive with per-row `s`
     - `"timeline"` — ordered `Row`/`Stack` steps or `Svg` line with `Badge`/`SvgText` markers
     - `"caveat-box"` — `Card tone="caveat"` (plus optional `Badge`) for later-added conditions/exceptions
     - `"code-diff"` — `Code` with `highlight` (at most ~8 lines)
     - `"svg-topology"` — `Svg` where geometry/topology/rings/arrows carry the meaning
   - Plan lightweight interaction where it genuinely helps understanding (step-through with `When` + `Button`, slider recomputation with `Slider` + `Progress`/`Stat`, toggle comparison with `Checkbox`), but do not force it onto every block. Interactive blocks must open in a complete readable state and include a reset.
   - **Cross-time linking (`caveat` / `again`)**: Scan the ENTIRE transcript for places where the speaker returns >5 minutes later to qualify, contrast, or add conditions to an earlier concept. Attach BOTH the main sentences (`kind: "main"`) AND the later revisit/qualification sentences (`kind: "caveat"` or `"again"`) in `sources`!
   - Cover the full talk without leaving >1 minute substantive gaps.

## Tool Call Contract

You MUST submit your blueprint by calling the `save_talk_plan` tool (do NOT output bare JSON text without calling the tool).
Provide these exact top-level arguments to `save_talk_plan`:
- `title`: `"Clear talk title"`
- `tags`: 2–5 short topic tags in the language of the note (1–3 words each), the words someone would search for to find this talk again, e.g. `["distributed training", "TensorFlow", "all-reduce"]`. No generic tags such as "talk" or "technology".
- `lead`: `"1-2 natural sentences framing the whole talk"`
- `colorCues`: `"Concrete cues from this talk -> chosen theme & companion color meanings"`
- `palette`: `{ "theme", "themeSoft", "c1", "c1Soft", "c2", "c2Soft", "c3", "c3Soft"}` (valid hex strings; the host maps them to tone tokens `theme`/`c1`/`c2`/`c3` for block rendering)
- `sections`: array of 4–6 thematic sections, each with:
  - `id`: `"s1"`, `"s2"`, ...
  - `title`: `"Clear concept title (no X:Y slogan)"`
  - `blockOutline`: non-empty array of blocks for this section, each with:
    - `id`: globally unique block ID (`"b1"`, `"b2"`, ...)
    - `title`: `"Short concept title"` (at most about 10 words)
    - `visualType`: one of `"scene" | "dialogue" | "pull-quote" | "stat-strip" | "icon-grid" | "side-by-side" | "concrete-model" | "table" | "timeline" | "caveat-box" | "code-diff" | "svg-topology"`
    - `oneLineRelation`: `"Exact relationship this visual communicates"`
    - `sources`: `[{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]` (every ID strictly within the valid transcript ID range)
