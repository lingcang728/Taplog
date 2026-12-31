# Rules for AI coding agents

This repository holds the **Taplog v0.7.0 demo** (`src/`, `public/`, `test/`) and the Group 9 course project documents (`docs/project/`).

## Do not reuse Taplog code without asking

- The Taplog demo is an early exploration. The new prototype is **not** built on top of it.
- Do **not** import, copy or adapt any Taplog component, module, style or data (for example the player, subtitles, timeline, cards or the built-in M1/M2 talks) on your own.
- If you think a piece of Taplog code, or any other existing code, would help, **stop and ask the team first**. Name the file and explain why. Use it only after a team member says yes.
- The built-in M1/M2 talks are fabricated, and their audio is synthesized. Never use them as research data.

## Secrets

- API keys (Aliyun speech recognition, DeepSeek) go only in a local `.env`, which is git-ignored. This repository is **public**: never commit keys, and keep `.env.example` to variable names only.

## Project documents

- The plan is `docs/project/项目总计划.md`, the task list is `docs/project/任务表.md`, and the software plan is `docs/project/软件开发计划.md`. Follow them for scope: a computer-only web app with a local backend that records or imports a talk, generates illustrated notes that grow while recording, replays the audio on right-click, marks points covered again later, and answers questions.
- Language: sketches and the working demo use a Chinese UI for now. The final app UI and the report are in English; notes follow the language of the talk.

## Continuous corners, capsules, and uniform strokes (`app/web/`)

- **Single source of truth (design tokens)**: All corner curvature, capsule curve parameters, radius tokens, and stroke widths live in `app/web/src/tokens.css` (and are read at runtime via `app/web/src/lib/tokens.ts`). Never scatter hardcoded `corner-shape: squircle`, `superellipse(...)`, or magic corner/radius numbers across components, stylesheets, or SVG/Canvas helpers — edit `--corner-k` and radius/stroke tokens in `tokens.css` only.
- **Continuous-curvature corners everywhere**: Every rounded rectangle in the app (including small badges like `.tab-key`, popovers, cards, inputs, dialogs, tooltips, and SVG/Canvas boxes) must use continuous-curvature corners (`corner-shape: var(--corner)` in CSS; `smoothPath(...)` in `app/web/src/lib/shape.ts` for SVG/Canvas). Never add a new rounded rectangle with `corner-shape: round` or a raw SVG `<rect rx=...>`. Only true circles (`width === height`, `border-radius: 50%`, with no straight edge) may use `corner-shape: round`.
- **Continuous-curvature capsules everywhere**: Every capsule / pill-shaped control (pills, chips, search bar, selects, menu items, block chips, single-line message bubbles/suggestions/composer, bottom bar, progress meters, drag grips, and SVG/Canvas capsules) must use the continuous-curvature capsule curve (matching the home page record button `.pill.rec` / `.recset::before` via the shared `clip-path: shape(...)` rule in `styles.css`, or `capsulePath` / `sideCapsulePath` in `shape.ts`). Never fall back to a plain circular `border-radius: 999px; corner-shape: round` capsule.
- **Strictly uniform stroke width & concentric nesting**: Never use native CSS `border`, `outline`, or `box-shadow: 0 0 0 <w>` directly on a continuous-curvature rectangle or capsule (browsers shrink inner radii by `R - w`, which makes corners visibly thicker than straight edges). Always draw borders and focus/selection rings via the shared exact normal-offset `::after` ring rules in `styles.css` (or an SVG `<path stroke="...">` built with `smoothPath(...)` for dashed strokes), and derive nested concentric container radii using `var(--corner-inset)` (`R_outer = R_inner + pad * var(--corner-inset)`, or `(r_circle + pad) * var(--corner-inset)` around capsules/circles).

## 本地编译与构建规范

本机所有编译与完整测试统一遵守 [BUILD_GUIDE.md](~/.local/lib/agent-build/BUILD_GUIDE.md)（若本机存在该文件，以其中规则为准：平时尽量编 Debug，要测真实性能/卡顿或正式发版再用 Release，经 `agent-build` 统一单槽队列调度，保留本项目既有构建授权与验证门禁）。
