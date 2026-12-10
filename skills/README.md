# Skills

Reusable prompt and design-system files behind the note pages in [`../wetype-notes/`](../wetype-notes/).

## `wetype-visual-note`

Turns a transcript, a recording, a WeChat input-method voice-note share link, a discussion log or an article into a single-file HTML visual note. It keeps the layout, colour and diagram system of the WeChat voice-note notes: **the pictures carry the content, the text only connects them**.

- `SKILL.md` — the procedure, the diagram-plus-text rules, and the hard limits.
- `references/visual-system.md` — palette, type scale, spacing rhythm, title decoration, and the SVG coordinate and font-size rules.

The skill assumes two companion skills that are **not** bundled here: `audio-transcribe` (speech-to-text with Aliyun Qwen) and `de-ai-writing` (a Chinese de-AI editing pass). Without them it still runs from an existing transcript; skip the corresponding step and say so.

The 20 lecture pages in `wetype-notes/` were produced with this skill, and `wetype-notes/PROMPT_UNIVERSAL.md` is the prompt version used to drive it.

Copied here on 2026-12-10 from the author's own skill collection, with the local absolute paths replaced by plain skill names.
