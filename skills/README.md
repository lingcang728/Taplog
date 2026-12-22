# Skills

Reusable prompt and design-system files behind the note pages in [`../wetype-notes/`](../wetype-notes/) and the Taplog app's generated lecture notes.

## `intelligent-ui-lecture-note`

The **Taplog app's Intelligent UI version** of the visual-note skill. It turns a transcript, recording, or discussion log into Taplog lecture-note blocks whose `ui` field is Intelligent UI source (Markdown + `{{ JS }}` + JSX primitives + `${}` interpolation) rendered by the host web app. It keeps the core aesthetics and workflow of `wetype-visual-note` — **the pictures carry the content, the text only connects them**, relation-first diagrams, concrete drawings, de-AI writing, language matching the talk, per-part sentence provenance, self-checking — but replaces free HTML/CSS/SVG/Lucide markup with a closed primitive set, host colour tokens (`theme` / `c1` / `c2` / `c3` and semantic tokens), `useState`-based interaction primitives, and `s` / `k` provenance attributes for right-click audio replay.

- `SKILL.md` — the procedure, diagram-plus-text rules, provenance, and hard limits (Chinese).
- `references/format.md` — the complete Intelligent UI contract v1: block JSON, source syntax, exact primitive props, colour tokens, SVG rules, attribution, interaction, legal examples, and self-check list.
- `examples/` — legal Intelligent UI note block examples (maintained separately from this README).

## `wetype-visual-note` (legacy single-file HTML)

The older version turns a transcript, a recording, a WeChat input-method voice-note share link, a discussion log or an article into a **single-file HTML** visual note. It keeps the layout, colour and diagram system of the WeChat voice-note notes: **the pictures carry the content, the text only connects them**. It lets the model write free HTML, CSS, inline SVG and Lucide tags for a standalone page; for Taplog app blocks (Intelligent UI), use `intelligent-ui-lecture-note` instead.

- `SKILL.md` — the procedure, the diagram-plus-text rules, and the hard limits.
- `references/visual-system.md` — palette, type scale, spacing rhythm, title decoration, and the SVG coordinate and font-size rules.

Both skills assume two companion skills that are **not** bundled here: `audio-transcribe` (speech-to-text with Aliyun Qwen) and `de-ai-writing` (a Chinese de-AI editing pass). Without them they still run from an existing transcript; skip the corresponding step and say so.

The 20 lecture pages in `wetype-notes/` were produced with `wetype-visual-note`, and `wetype-notes/PROMPT_UNIVERSAL.md` is the prompt version used to drive it. `intelligent-ui-lecture-note` is the format used by the Taplog app's live/final note agents (see `app/prompts/visual-note-rules.md`, `note-format.md`, `live-notes.md`, `rewrite-plan.md`, `final-notes.md`).

Copied here on 2026-12-10 from the author's own skill collection, with the local absolute paths replaced by plain skill names.
