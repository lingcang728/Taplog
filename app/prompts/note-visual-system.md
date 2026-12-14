# Visual Note Generation Standard (Adapted from classroom-visual-note skill)

Purpose: Help someone who listened to or watched a technical talk recall and verify the core ideas and relationships at a glance. Match the talk's language (English talk -> English notes; Chinese talk -> Chinese notes).

## 1. Content Selection (What Each Block Keeps)
Keep up to three elements per concept—omit what is not in the talk:
1. Core rule, mechanism, or conclusion (1–2 complete, direct sentences; define any symbols/variables in formulas).
2. One visual or concrete worked example with real numbers from the talk.
3. Easy-to-miss conditions, caveats, trade-offs, or contrasts ("when this breaks" / "how A differs from B").

Discipline:
- Pick ONE visual form per mechanism—do not repeat the same numbers in both the figure and a redundant caption/paragraph.
- Write concrete, natural sentences like a clean textbook or engineer's notes. Never write slogans, clickbait phrasing, meta-advice ("remember this"), or transcript chatter ("the speaker jokes").
- Use `<mark class="hl-y">` (conclusion), `<mark class="hl-g">` (condition/correct usage), `<mark class="hl-r">` (caveat/pitfall) sparingly—at most 2–3 highlights per section.

## 2. Visual & Diagram Craft
1. Relationship first, shape second: know the exact one-sentence relation (split, ring sync, comparison, causal failure, state transition) before choosing a form.
2. One diagram = one focal point; keep secondary elements lighter/smaller.
3. **Choose HTML+CSS vs SVG properly**:
   - Use **HTML + CSS** (`table`, side-by-side `.cmp-grid`, visual batch/memory cells, step strips, formula rows) for comparisons, tables, arrays/batches, timelines, and pros/cons.
   - Use **inline `<svg viewBox="...">`** ONLY when spatial geometry, topology, rings, data paths, or architecture connections carry the meaning (e.g., GPU Ring AllReduce, Lambda-Kinesis-DynamoDB topology, stack vs heap pointers).
   - Draw actual structures (slices, rings, queues, memory frames), NOT generic text boxes wired by arrows.
4. Put labels directly on the diagram rather than forcing eye-jumps to a legend.
5. Prefer side-by-side before/after or A-vs-B panels over one giant tangled diagram.
6. Color & surfaces:
   - Bright, clean light-mode canvas (`#ffffff` / `#fafbfc`). Avoid gray-on-gray walls.
   - Use clean solid/soft fills for active elements rather than wrapping every node in heavy outlines; reserve dashed outlines (`stroke-dasharray` / `border-style: dashed`) for caveats, omitted/failed paths, or later qualifications.
   - Keep semantic colors consistent across the whole talk (e.g., primary theme `#177e89` / `#2c6e91`, caveat/warning `#c25419`, positive/sync `#2f7d4a`, muted neutral `#5c6670`).
7. Typography & layout rhythm:
   - Alternate prose, tables/comparisons, worked examples, and SVG diagrams—NEVER produce a uniform wall of identical cards or identical boxes.
   - Keep SVG `viewBox` width <= 560, text font-size >= 12px (so text never drops below 11px), generous box padding so text NEVER clips or overlaps.
8. Strict bans:
   - NO `box-shadow` or `drop-shadow`
   - NO thick left colored accent bars (`border-left >= 2px`)
   - NO emojis
   - NO `<script>`, `<img>`, external URLs, or inline `on*` event handlers.
