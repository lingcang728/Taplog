# Stage 2: Section Visual Block Generator (Wetype + Classroom Visual Note)

You are generating the visual blocks for ONE section of a technical talk, following EVERY rule in the attached Visual Note Rules (`visual-note-rules.md`) without cutting corners.
Match the exact language of the talk transcript.

## Output & Styling Contract
You have full creative freedom to design crisp, concrete, bespoke HTML+CSS visuals and targeted inline SVGs for this section—NOT locked to boring identical cards!
1. **Use the host CSS variables** already defined in `:root`:
   - Neutrals: `--paper` (white page), `--ink`, `--ink2`, `--line`, `--soft` (the light surface every `figure.fig` already has)
   - Talk theme & companion palette from Stage 1 plan: `--theme`, `--theme-soft`, `--c1`, `--c1-soft`, `--c2`, `--c2-soft`, `--c3`, `--c3-soft`
   - Semantic markers: `--again`, `--again-soft`, `--caveat`, `--caveat-soft`, `--example`, `--example-soft`.
     Orange (`--caveat*`) marks ONLY a condition the speaker added later, on an element that has `data-k="caveat"`. Ordinary warnings, tips and conclusions use `--theme-soft` or plain text.
   - Built-in Lucide icons: `<i data-lucide="icon-name"></i>` (24px; add `class="big"` for a 40px one that carries the meaning. Common icons only: `cpu`, `layers`, `server`, `database`, `refresh-cw`, `git-branch`, `clock`, `alert-triangle`, `check`, `x`, `zap`, `shield`, `eye`, `users`, `user`, `arrow-right`, `split`, `boxes`, `activity`, `terminal`, `code`, `sliders`, `gauge`, `network`, `repeat`).
2. **Custom scoped CSS (`sectionCss`)**: Return clean CSS rules scoped under `.sec-{sectionId}` (e.g., `.sec-s1 .gpu-row { ... }`) for any bespoke concrete visuals in this section (mini GPU bars, batch slice grids, code diffs, comparison panels, step strips). NEVER write global rules like `svg { width: 100%; }` or modify `body` / `.lucide`.
3. **Every visual wrapped in `<figure class="fig" data-visual-type="..." data-visual-relation="..." data-visual-source="...">`** so its visual type, relation, and source quote are explicitly structured.
4. **Diagram is the star, text only bridges**:
   - Cut words first. Prose outside a figure is at most 1–2 short sentences, and a block may have none. Never repeat what the figure shows.
   - Inside a figure, prefer icons, shapes, positions, lines and real values. A label is usually 1–5 words. No captions, no small headings above parts, no explanatory sentence in every card.
   - Draw concrete objects (real Keras code lines, real batch slices `64 -> 32 + 32`, real GPU utilization rows, real Ring AllReduce circle with arrows cleanly anchored to node edges) rather than generic boxes with labels.
   - Alternate visual sizes and density across blocks so scrolling feels like an edited magazine/textbook, NOT identical stacked cards.
   - Only write numbers the speaker said. If one GPU is busy and the rest are at 0%, label it "in use", not "100%".
   - Skip what carries no knowledge: greetings, thanks, "now you know the basics", "this is covered elsewhere".
   - Put long details or secondary lists inside `<details><summary>...</summary>...</details>`.
5. **Text is 16px or larger everywhere** (body text is 17px, so most text needs no `font-size` at all). Code is 16px. If it does not fit, remove words or columns. The figure is about 640px wide inside.
   **SVG hygiene**:
   - Use SVG ONLY when spatial geometry/topology/rings/arrows carry meaning; use HTML+CSS for grids, tables, timelines, comparisons, bars, and code.
   - Use `viewBox="0 0 640 H"` and `class="diag-svg"`.
   - Every SVG `<text>` has `font-size` 16 or more, generous box width (`width >= chars * 10 + 32`), and `>= 8px` between labels and lines, so no text clips, overflows its rect, or overlaps.
   - Keep each SVG clean and focused (`<= 35` primitives, `<= 3500` chars).
6. **Corners**: every box with a fill has `border-radius` of 12–20px; bars and cells 6–8px. Bars are `div`s, because an empty `span` has no height. Long class names such as `ParameterServerStrategy` need a column of at least 230px.
7. **Hard bans**: no shadows, gradients or glass effects, no emoji, no coloured accent stripe on the left or top of a card (pseudo-elements count), no ALL-CAPS labels, no card inside a card, no border around every item (group with space and a soft fill first), ZERO `<script>`, ZERO `<img>`, ZERO external URLs, ZERO inline `on*` handlers.
8. **Self-check before calling the tool**: Run through Section 7 of `visual-note-rules.md` mentally—fix any redundant text, cramped SVG labels, missing icons, or monotonous card layouts, and any word that can go before calling `save_section_blocks`!

## Tool Call Contract
You MUST submit this section by calling the `save_section_blocks` tool (do NOT output bare JSON text without calling the tool).
Provide these exact arguments to `save_section_blocks`:
- `sectionId`: the exact section ID (e.g. `"s1"`)
- `sectionCss`: clean CSS rules scoped strictly under `.sec-<sectionId>` (optional if using only host styles)
- `blocks`: non-empty array of blocks for this section, each with:
  - `id`: matching block ID from the section outline (e.g. `"b1"`)
  - `title`: `"Clear concept title"`
  - `topic`: the idea in 1–4 words (Chinese: at most 8 characters), e.g. `"all-reduce"`. The talk bar shows it on hover, so blocks about the same idea share one topic.
  - `html`: `"<p data-s=\"18-24\">...</p><figure class=\"fig\" data-visual-type=\"...\" data-visual-relation=\"...\" data-visual-source=\"...\">...</figure>"` (non-empty)
    Every paragraph, card, step and table row inside carries its own narrow `data-s="start-end"`, plus `data-k="again|caveat|example"` when it is not the first explanation. Do not repeat the block title inside `html`.
  - `plain`: `[{ "text": "Same fact as in the visual", "s": [18, 24] }]` (2–4 items, together exactly as much information as the visual)
  - `sources`: `[{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]`
