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
| `server/src/live.ts` | One recording: saves sound, transcribes, survives a restart |
| `server/src/jobs.ts` | One import, and the final pass of every talk; both go on where they stopped after a restart |
| `server/src/talk-notes.ts` | From sentences to a growing note, the same for a recording and an import |
| `web/src/ui/TalkVideo.tsx` | The talk's video at the foot of the overview; shown from the start, can be put away or fill the window |
| `web/src/ui/Ask.tsx` | The question panel, built on [assistant-ui](https://www.assistant-ui.com) (MIT) with our own styles |
| `web/src/intelligent-ui/people.tsx` | The people in drawings: hair, face, clothes, build and skin follow from who is meant, pose and arms from what they do; a note may add shapes of its own or draw people entirely by itself |
| `web/src/intelligent-ui/` | Intelligent UI note blocks: prefix-tolerant compiler, per-block sandbox runtime, React primitive renderer and styles |
| `server/src/agents/` | Live notes, the final rewrite, questions, suggested questions and block labels |
| `server/src/settings.ts` | What the listener chose: note language, length of explanations, automatic final note |
| `server/src/validate.ts` | Rules every generated block must pass (Intelligent UI `ui` source, plus legacy `html` notes) |
| `prompts/` | Instructions for the models (shared drawing rules and format, live notes, plan and final notes) |
| `experiments/intelligent-ui-playground/` | Standalone zero-dependency prototype that demonstrates token streaming, sandboxing and the escape hatch |
| `web/preview.html` + `web/src/preview.tsx` | Lightweight dev preview (no liquid glass / WebGL): simulated live speech → Agent streaming the red-black-tree example, plus the finished note |

## Note blocks

New note blocks store an Intelligent UI source string in `ui`: top-level Markdown, `{{ JS }}` blocks (only `useState` state) and JSX primitives such as `Stack`, `Row`, `Card`, `Text`, `Stat`, `Table`, `Svg` and `When`. Every visible part carries `s="start-end"` (and optionally `k="caveat|again|example"`), which the web renderer maps to the `data-s` / `data-k` attributes used for right-click audio replay and the overview rail.

The block source is compiled in the page, executed in a hidden sandboxed iframe (opaque origin, CSP `default-src 'none'`), and drawn with host-controlled React primitives. Palette colours come from `tone` and SVG token names (`theme`, `c1`, `c2`, `c3`, semantic tokens), never raw CSS. Blocks of older notes that only have `html` are not drawn any more; write such a note again to get `ui` blocks. The skill and a worked example live in `skills/intelligent-ui-lecture-note/`.

### One way from words to a note

A recording and an import differ only in where the words come from. Both hand their sentences to `TalkNotes` (`server/src/talk-notes.ts`), and `NoteWriter` writes the note while they come in: one request at a time, always with the earliest sentences that are not in the note yet. When the talk is over, both end in the same final pass (`agents/rewrite-agent.ts`): a plan first, then one section after the other. The live note and the final note share the same rules (`prompts/visual-note-rules.md`), the same format (`prompts/note-format.md`) and the same code (`agents/note-run.ts`).

Nothing is written or transcribed in parallel, so what was said first is always on the page first. The price is that a long import takes longer to finish.

The model answers in plain text. A `@@block Title | topic | 12-18` line opens a block and names its sentences before its first word, so the page can tie it to the sound at once; what follows is the block's `ui`. The server passes this on as `note_open`, `note_text` and `note` (saved) or `note_drop`. The page (`web/src/lib/stream.ts`) shows the words at an even pace, one block after the other, in the same element that stays when the block is saved. A block whose sentences are not known gets no line to the time bar.

### What the page says while it waits

The server reports each step it really takes (`setWork` in `server/src/hub.ts`: cutting the sound, listening, asked the model, the model writes, trying again) and the page puts it into words (`web/src/lib/progress.ts`). No text is on a timer.

While a talk is recorded, the left column shows the outline as it grows; while a file is imported, it shows the words with a time about once a minute.

### A note for someone who was not there

The final note is written for a reader who knows nothing about the talk. Four steps see to that (`agents/rewrite-agent.ts`):

1. `agents/hearing.ts`: speech recognition mishears names. Several requests at once look for such words, twice; a correction counts when two of them agree or the right name stands elsewhere in the talk. Everything after this works on the corrected text. The transcript on the page stays as it was heard.
2. The plan holds a summary of the talk, its names and terms with an explanation, and for each block what the reader must understand and what they must be told first. Two blocks about the same sentences are sent back.
3. Each section is written with the whole transcript, that summary, the terms, and what the note has said so far.
4. `agents/proofread.ts`: while the next section is being written, one request reads the finished blocks as somebody who was not there (`prompts/cold-reader.md`), another compares them with the transcript (`prompts/fact-check.md`), and the code looks for numbers nobody said. Blocks with a problem are written once more, each on its own; if that fails, the first version stays.

When a note is written again, the old blocks turn pale and soft and are replaced from the top. The bar can stop it, which brings the old note back, and the version before stays in `note.previous.json` ("换回上一版" in the menu).

### Questions

Any question gets an answer, whether or not the talk covers it. What the speaker said comes with sentence numbers, which the page turns into play buttons; what the model adds from its own knowledge has none and is worded as such. It has no web access, so it says when something may have changed. The rules are in `prompts/live-qa.md`.

### Settings

The settings are on the home page. The menu with the three dots on a note holds what concerns that note alone.

`GET` and `PUT /api/settings` read and change `app/data/settings.json`. They are added to the instructions of every new block. With "same as the talk", the language is counted from the transcript, not left to the model.

## Tests

`npm test` in `app/server` runs the tests in `app/server/test/`: the stream format, the writing order, the note while it is written, cutting long sentences, the settings, the language of a talk, labels and people in drawings, misheard names, numbers nobody said, the block compiler with its sandbox, and the lines to the time bar. They need no key and no network.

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
