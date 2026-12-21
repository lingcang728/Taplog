# Talk notes prototype (Group 17)

A web app for one computer. It records or imports a talk, writes illustrated notes while the talk goes on, and plays the original sound when you right-click any part of the notes. Everything is stored in `app/data/` on this computer. The server only listens on `127.0.0.1`.

## Start

You need Node 22 or later, ffmpeg, and Google Chrome.

1. Copy `app/.env.example` to `app/.env` and fill in `QIANWEN_API_KEY` and `DEEPSEEK_API_KEY`. Never commit `.env`.
2. In the `app` folder, run `npm run setup` once, then `npm run dev`.
3. Open http://127.0.0.1:5173 in Chrome.

The interface is in Chinese for now. Open http://127.0.0.1:5173/?lang=en for English; `?lang=zh` switches back. All words are in `web/src/lib/text.ts`.

The app uses its liquid-glass WebGL interface by default. On Windows, Chrome and Edge compile the glass shader in the browser's GPU process, which takes a few seconds; the link is polled asynchronously (`KHR_parallel_shader_compile`) so the page stays interactive and hosts show their plain-CSS fallback until the glass takes over (macOS, iOS and Android compile it quickly). If you want the plain-CSS look for one page load, add `?lite=1` (no persistence). Software WebGL renderers (SwiftShader / llvmpipe) switch to the fallback automatically.

## Where things are

| Folder | What it does |
|---|---|
| `web/src/pages/` | Home (list, record, import) and Talk (recording and reading share this page) |
| `web/src/lib/recorder.ts` | Microphone, computer sound and screen; keeps unsent sound until the server has saved it |
| `web/src/lib/rail.ts` | Thumbnail, time bar and the lines between them |
| `web/src/lib/shape.ts` | Corners and capsules with continuous curvature |
| `server/src/live.ts` | One recording: saves sound, transcribes, adds notes, survives a restart |
| `web/src/ui/Ask.tsx` | The question panel, built on [assistant-ui](https://www.assistant-ui.com) (MIT) with our own styles |
| `web/src/intelligent-ui/` | Intelligent UI note blocks: prefix-tolerant compiler, per-block sandbox runtime, React primitive renderer and styles |
| `server/src/agents/` | Live notes, the final rewrite, questions, suggested questions and block labels |
| `server/src/validate.ts` | Rules every generated block must pass (Intelligent UI `ui` source, plus legacy `html` notes) |
| `prompts/` | Instructions for the models (Intelligent UI lecture-note rules, plan and section prompts) |
| `experiments/intelligent-ui-playground/` | Standalone zero-dependency prototype that demonstrates token streaming, sandboxing and the escape hatch |
| `web/preview.html` + `web/src/preview.tsx` | Lightweight dev preview (no liquid glass / WebGL): simulated live speech → Agent streaming the red-black-tree example, plus the finished note |

## Note blocks

New note blocks store an Intelligent UI source string in `ui`: top-level Markdown, `{{ JS }}` blocks (only `useState` state) and JSX primitives such as `Stack`, `Row`, `Card`, `Text`, `Stat`, `Table`, `Svg` and `When`. Every visible part carries `s="start-end"` (and optionally `k="caveat|again|example"`), which the web renderer maps to the `data-s` / `data-k` attributes used for right-click audio replay and the overview rail.

The block source is compiled in the page, executed in a hidden sandboxed iframe (opaque origin, CSP `default-src 'none'`), and drawn with host-controlled React primitives. Palette colours come from `tone` and SVG token names (`theme`, `c1`, `c2`, `c3`, semantic tokens), never raw CSS. Older notes with `html` blocks still render through the existing DOMPurify path. The skill and a worked example live in `skills/intelligent-ui-lecture-note/`.

While a live note is being generated, the server reads `toolcall_delta` events from the model, extracts the partial `ui` field and broadcasts `note_stream` messages over the talk WebSocket. The page renders the unfinished block in place with a “正在生成界面…” tag; when the tool finishes, the normal `note` message replaces the draft with the saved block at the same position, so the same block component (and its local interaction state) carries over.

## Lightweight preview (`web/preview.html`)

With the web dev server running (`npm run dev` in `app/web`), open `http://127.0.0.1:5173/preview.html`. It loads no liquid glass / WebGL and has three tabs:

- **真实录音**: plays a local test clip and syncs the raw ASR lines (local Cohere Transcribe 2.0, word-level timestamps) and streaming Intelligent UI blocks to the audio clock. The clip, transcript and `session.json` live in gitignored `app/data/real-test/` and are served locally by a small dev middleware; missing data simply hides the tab.
- **直播演示**: the scripted 18-sentence red-black-tree example that grows block by block while simulated speech continues.
- **完整笔记**: the finished note and its plain-text version.

## Models

| Job | Model |
|---|---|
| Live transcription | Qianwen `qwen-audio-3.1-asr-flash-streaming` |
| Transcription of files | Qianwen `qwen-audio-3.1-asr-flash-filetrans` |
| Live notes, final notes and questions | DeepSeek `deepseek-v4.1-flash` through OpenCode Go (`DEEPSEEK_*` in `.env`) |

Sound is sent to Qianwen. Text, and pictures attached to a question, are sent to DeepSeek through OpenCode Go.
