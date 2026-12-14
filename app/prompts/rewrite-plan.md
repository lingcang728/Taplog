# Stage 1: Full-Talk Planning Prompt (Wetype + Classroom Visual Note)

You will read the full numbered transcript of a technical talk and design a visual-note blueprint BEFORE writing any blocks.
Strictly follow ALL rules in the attached Visual Note Rules (`visual-note-rules.md`)—do NOT simplify away visual variety, concrete object drawings, color cues, icons, or self-checks.

Match the exact language of the talk transcript (English talk -> English notes; Chinese talk -> Chinese notes).

## What You Must Plan Carefully
1. **Core takeaway** (`core`): The 1–2 central ideas a reader must remember.
2. **Domain kicker** (`kicker`): Short knowledge-domain tag (e.g., `DISTRIBUTED ML · TENSORFLOW` — NEVER genre labels like "Lecture Notes" or "Talk Summary").
3. **Content-derived color palette** (`palette`): Pick 1 theme color from concrete cues in THIS talk (NOT generic "calm blue"), plus 2–3 harmonious companion colors with fixed semantic roles across the whole talk (e.g. sync/device vs async/server vs bottleneck/data). Keep light-mode soft fills clean and bright; also provide dark-mode counterparts.
4. **Optional title decoration** (`titleDecoration`): If a concrete physical/technical motif from the talk fits cleanly (e.g., GPU cluster ring, storage shards), describe it in 1 line; otherwise `"none"`.
5. **Thematic sections (4–6 sections)** & **visual blocks**:
   - Design magazine-like pacing: alternate pull-quotes, big numbers, icon grids (specify exact Lucide icon names like `cpu`, `layers`, `refresh-cw`, `alert-triangle`, `git-branch`, `clock`, `database`, `server`, `check`, `x`, `zap`, `shield`), concrete mini-models (GPU utilization bars, batch slice grids, minimal 3–5 line code diffs), side-by-side comparisons, decision tables, dashed caveat callouts, and spatial SVG diagrams ONLY where topology/ring/paths carry meaning!
   - **Cross-time linking (`caveat` / `again`)**: Scan the ENTIRE transcript for places where the speaker returns >5 minutes later to qualify, contrast, or add conditions to an earlier concept. Attach BOTH the main sentences (`kind: "main"`) AND the later revisit/qualification sentences (`kind: "caveat"` or `"again"`) in `sources`!
   - Cover the full talk without leaving >1 minute substantive gaps.

## Tool Call Contract
You MUST submit your blueprint by calling the `save_talk_plan` tool (do NOT output bare JSON text without calling the tool).
Provide these exact top-level arguments to `save_talk_plan`:
- `kicker`: `"DOMAIN · SUBDOMAIN"` (short knowledge-domain tag, never genre labels)
- `title`: `"Clear talk title"`
- `lead`: `"1-2 natural sentences framing the whole talk"`
- `colorCues`: `"Concrete cues from this talk -> chosen theme & companion color meanings"`
- `palette`: `{ "theme", "themeSoft", "c1", "c1Soft", "c2", "c2Soft", "c3", "c3Soft", "themeDark", "themeSoftDark" }` (valid hex strings)
- `sections`: array of 4–6 thematic sections, each with:
  - `id`: `"s1"`, `"s2"`, ...
  - `title`: `"Clear concept title (no X:Y slogan)"`
  - `blockOutline`: non-empty array of blocks for this section, each with:
    - `id`: globally unique block ID (`"b1"`, `"b2"`, ...)
    - `title`: `"Clear concept title"`
    - `visualType`: one of `"pull-quote" | "stat-strip" | "icon-grid" | "side-by-side" | "concrete-model" | "table" | "timeline" | "caveat-box" | "code-diff" | "svg-topology"`
    - `oneLineRelation`: `"Exact relationship this visual communicates"`
    - `sources`: `[{ "sentences": [startId, endId], "kind": "main" | "again" | "caveat" | "example" }]` (every ID strictly within the valid transcript ID range)
