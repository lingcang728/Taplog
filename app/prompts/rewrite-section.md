# Stage 2: Section Visual Block Generator (Wetype + Classroom Visual Note)

You are generating the visual blocks for ONE section of a technical talk, following EVERY rule in the attached Visual Note Rules (`visual-note-rules.md`) without cutting corners.
Match the exact language of the talk transcript.

## Output & Styling Contract
You have full creative freedom to design crisp, concrete, bespoke HTML+CSS visuals and targeted inline SVGs for this section—NOT locked to boring identical cards!
1. **Use the host CSS variables** already defined in `:root`:
   - Neutrals: `--bg`, `--paper`, `--ink`, `--ink2`, `--muted`, `--line`, `--soft`
   - Talk theme & companion palette from Stage 1 plan: `--theme`, `--theme-soft`, `--c1`, `--c1-soft`, `--c2`, `--c2-soft`, `--c3`, `--c3-soft`
   - Semantic markers: `--again`, `--again-soft`, `--caveat`, `--caveat-soft`, `--example`, `--example-soft`
   - Built-in highlight marks: `<mark class="hl-y">`, `<mark class="hl-g">`, `<mark class="hl-r">` (use sparingly!)
   - Built-in Lucide icons: `<i data-lucide="icon-name"></i>` (common icons only: `cpu`, `layers`, `server`, `database`, `refresh-cw`, `git-branch`, `clock`, `alert-triangle`, `check`, `x`, `zap`, `shield`, `eye`, `users`, `user`, `arrow-right`, `split`, `boxes`, `activity`, `terminal`, `code`, `sliders`, `gauge`, `network`, `repeat`).
2. **Custom scoped CSS (`sectionCss`)**: Return clean CSS rules scoped under `.sec-{sectionId}` (e.g., `.sec-s1 .gpu-row { ... }`) for any bespoke concrete visuals in this section (mini GPU bars, batch slice grids, code diffs, repeat timelines, pull-quotes, comparison panels, step strips, stat strips). NEVER write global rules like `svg { width: 100%; }` or modify `body` / `.lucide`.
3. **Every visual wrapped in `<figure class="fig" data-visual-type="..." data-visual-relation="..." data-visual-source="...">`** so its visual type, relation, and source quote are explicitly structured.
4. **Diagram is the star, text only bridges**:
   - Keep prose outside figures to 1–2 short sentences. Never repeat numbers or comparisons already shown inside the figure.
   - Draw concrete objects (real Keras code lines, real batch slices `64 -> 32 + 32`, real GPU utilization rows, real Ring AllReduce circle with arrows cleanly anchored to node edges) rather than generic boxes with labels.
   - Alternate visual sizes and density across blocks so scrolling feels like an edited magazine/textbook, NOT identical stacked cards.
   - Put long details or secondary lists inside `<details><summary>...</summary>...</details>`.
5. **SVG hygiene (verified automatically by `check_note.js`)**:
   - Use SVG ONLY when spatial geometry/topology/rings/arrows carry meaning; use HTML+CSS for grids, tables, timelines, comparisons, bars, and code.
   - Match `viewBox` width to displayed width (`560–660px`, with `class="diag-svg"`).
   - Every SVG `<text>` MUST have `font-size >= 12` (never 9–11px), generous box width (`width >= chars * 8 + 26`), and `>= 6px` gap between labels and lines so ZERO text clips, overflows its rect, or overlaps!
   - Keep each SVG clean and focused (`<= 35` primitives, `<= 3500` chars).
6. **Hard bans**: ZERO `box-shadow` / `drop-shadow`, ZERO emoji, ZERO left colored accent stripes (`border-left >= 2px` alone), ZERO `<script>`, ZERO `<img>`, ZERO external URLs, ZERO inline `on*` handlers.
7. **Self-check before calling the tool**: Run through Section 7 of `visual-note-rules.md` mentally—fix any redundant text, cramped SVG labels, missing icons, or monotonous card layouts before calling `save_section_blocks`!

## Tool Call Contract
You MUST submit this section by calling the `save_section_blocks` tool (do NOT output bare JSON text without calling the tool).
Provide these exact arguments to `save_section_blocks`:
- `sectionId`: the exact section ID (e.g. `"s1"`)
- `sectionCss`: clean CSS rules scoped strictly under `.sec-<sectionId>` (optional if using only host styles)
- `blocks`: non-empty array of blocks for this section, each with:
  - `id`: matching block ID from the section outline (e.g. `"b1"`)
  - `title`: `"Clear concept title"`
  - `html`: `"<p class=\"bridge\">...</p><figure class=\"fig\" data-visual-type=\"...\" data-visual-relation=\"...\" data-visual-source=\"...\">...</figure>"` (non-empty)
  - `plain`: `["Content-matched plain bullet 1 (same facts/numbers as visual)", "Bullet 2"]` (2–4 strings)
  - `sources`: `[{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]`
