<div align="center">

<img src="public/taplog-icon.png" alt="AnchorNote icon" width="64" height="64" />

# AnchorNote (Taplog)

**Traceable Visual Notes for Long Talks**

English | [简体中文](./README.zh-CN.md)

[![Local-First](https://img.shields.io/badge/Local--First-127.0.0.1-6E64B4)](#data-and-privacy)
[![Live Notes](https://img.shields.io/badge/Notes-Grow%20While%20Listening-3D5A80)](#how-it-works)
[![Intelligent UI](https://img.shields.io/badge/Intelligent%20UI-Sandboxed%20Interactive%20Blocks-448B6E)](#how-it-works)
[![License: MIT](https://img.shields.io/badge/License-MIT-76728A)](./LICENSE)

<br />

<img src="docs/screenshots/live-preview.png" alt="Live preview: the agent streams an interactive red-black tree note while simulated speech arrives" width="960" />

</div>

---

## What is AnchorNote?

**AnchorNote** is the Group 9 prototype in this repository (the project began as the early **Taplog v0.7.0** exploration). It is a local web app for one computer that turns a live talk or a recorded audio/video file into **diagram-centered visual notes**. Notes grow while the talk is playing, every paragraph stays tied to the exact sentences that produced it, and **right-clicking any note block replays the original audio** with synchronized captions.

- **Notes that grow while the talk goes on** — Live transcription and a streaming note writer work sentence by sentence; blocks appear and draw themselves as the speaker talks.
- **Diagram-centered Intelligent UI blocks** — Each block is compiled from Markdown, small `useState` interactions and JSX primitives (`Stack`, `Row`, `Card`, `Text`, `Stat`, `Table`, `Svg`, `When`, …), executed in a sandboxed iframe and rendered with host-controlled React primitives. Notes are interactive, not static bullet lists.
- **Right-click audio replay** — Right-click any note block or paragraph to play the exact original audio with synchronized captions; a cursor-following hint teaches the gesture to new readers.
- **Dual timeline for cross-time context** — A right-hand rail maps note thumbnails to talk time and color-codes first mentions, repeated mentions, later caveats and examples.
- **Live Q&A with citations** — Ask questions during recording or later; answers drawn from the talk include sentence numbers that turn into play buttons. Questions outside the talk are answered from the model's own knowledge and marked as such.
- **Final pass for a cold reader** — After a recording or import ends, AnchorNote plans the note, writes section by section with the whole transcript, corrects misheard names, runs cold-reader and fact-check passes, and keeps the previous version for restore.
- **Local-first** — Audio, transcripts, notes, questions and settings live in `app/data/` on this computer. The server listens only on `127.0.0.1`; there are no accounts or cloud storage.

---

## Visual Tour

All screenshots were captured from the running app and its lightweight preview (`app/web/preview.html`).

### 1. Live preview: speech arrives, the interface grows

Left: simulated live speech arriving sentence by sentence. Right: the agent is already drawing the next Intelligent UI block (`3,258 / 9,352 characters`), with working buttons and step controls that keep their state while more source arrives.

<img src="docs/screenshots/live-preview.png" alt="Live preview: simulated speech on the left and a streaming interactive note on the right" width="960" />

### 2. Real recording test

A 60-second real recording played through the preview: local Cohere Transcribe 2.0 word-level timestamps on the left, and note blocks streamed from the real audio clock on the right (the slider and cards are live).

<img src="docs/screenshots/real-recording.png" alt="Real recording preview with local transcript and streaming note blocks" width="960" />

### 3. Finished visual note

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/final-note.png" alt="Finished visual note: red-black tree properties with SVG diagram and table" />
      <p align="center"><sub>Diagram-first note block: SVG tree, path counts and a comparison table</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/final-interactive.png" alt="Interactive insertion-fix steps and a later caveat card" />
      <p align="center"><sub>Interactive step control (step 2 / 3) and a later <code>caveat</code> card</sub></p>
    </td>
  </tr>
</table>

### 4. Reading view: right-click to hear the speaker

The main app keeps the note in the center, the outline on the left, and the note/talk rail on the right. Right-clicking a block or paragraph plays the matching original audio in the bottom bar with captions; the rail shows where that part sits in the talk.

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/note-reading.png" alt="Main app reading view with right-click hint and dual timeline rail" />
      <p align="center"><sub>Reading view with the right-click hint and dual timeline rail</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/right-click-replay.png" alt="Right-click audio replay playing in the bottom bar" />
      <p align="center"><sub>Right-click replay: the bottom bar plays the cited sentence</sub></p>
    </td>
  </tr>
</table>

### 5. Interactive blocks in the main app

Intelligent UI blocks are not images: clicking **插入为红色 (Insert as red)** changes the tree, path counts and current state immediately. Hovering a block shows the right-click replay hint.

<img src="docs/screenshots/interactive-block.png" alt="Interactive red-black tree block after clicking insert as red" width="960" />

---

## Quick Start

### Requirements

- **Node.js 22+**
- **ffmpeg**
- **Google Chrome** or **Microsoft Edge** (for recording and the liquid-glass WebGL interface)

### Run the full app

```bash
git clone https://github.com/lingcang728/Taplog.git
cd Taplog/app
npm run setup
cp .env.example .env    # Windows PowerShell: Copy-Item .env.example .env
```

Fill `QIANWEN_API_KEY` and `DEEPSEEK_API_KEY` in `app/.env`. Never commit `.env`.

```bash
npm run dev
```

Open `http://127.0.0.1:5173` in Chrome or Edge. Add `?lang=en` for English UI and `?lang=zh` for Chinese. Add `?lite=1` to skip the WebGL liquid-glass layer for one page load. The local server runs at `http://127.0.0.1:8787`; the web page proxies `/api` and `/ws` to it.

### Lightweight preview (no server, no API keys)

```bash
cd app/web
npm run dev
```

Open `http://127.0.0.1:5173/preview.html`.

- **直播演示 (Live demo)** — scripted 18-sentence red-black-tree talk; watch blocks stream in with pause, replay and 1×/2×/4× speed.
- **完整笔记 (Final note)** — the finished note with a Visual / Text toggle.
- **真实录音 (Real recording)** — appears only when local test data exists in `app/data/real-test/` (git-ignored): plays the 60-second clip with a local Cohere transcript and word-level timestamps.

### First steps in the app

1. Click **录制 (Record)** to capture microphone, computer audio and/or screen. Choose what to record in the settings popover and confirm the consent notice. Notes start growing as soon as sentences arrive.
2. Or click **音视频转笔记 (Import)** to transcribe and write notes from a local audio/video file.
3. Open a talk from the list. Right-click any paragraph or block to hear the original audio; use the bottom bar for play/pause, speed, full transcript and **提问 (Ask)**.
4. Switch between **图文笔记 (Visual notes)** and **文字纪要 (Text version)** in the menu; open the video capsule at the foot of the right rail, or use the talk menu to rewrite the note, switch live/final versions, or restore the previous version.

---

## How It Works

### One path from words to a note

A recording and an import differ only in where sentences come from. Both hand their sentences to `TalkNotes` (`app/server/src/talk-notes.ts`), and `NoteWriter` writes the note while they arrive: one request at a time, always the earliest sentences not yet in the note. When the talk ends, both go through the same final pass (`app/server/src/agents/rewrite-agent.ts`): a plan first, then one section after another.

The live note and final note share the same rules (`app/prompts/visual-note-rules.md`), format (`app/prompts/note-format.md`) and code (`app/server/src/agents/note-run.ts`).

### Final pass: a note for someone who was not there

1. **Misheard names** (`agents/hearing.ts`): several requests look for names that speech recognition may have misheard; a correction counts when two agree or the right name appears elsewhere in the talk.
2. **Plan**: a summary, names and terms with explanations, and what the reader must understand before each block.
3. **Sections**: each section is written with the whole transcript, the summary, the terms and the note so far.
4. **Proofread** (`agents/proofread.ts`): a cold-reader pass and a transcript fact-check run while the next section is written; numbers nobody said are flagged; blocks with a problem are written once more.

The old blocks turn pale while a rewrite runs; stopping the bar brings the old note back, and the version before stays in `note.previous.json`.

### Questions

`app/prompts/live-qa.md` makes answers distinguish what the speaker said (with sentence numbers that become play buttons) from the model's own knowledge (no citation, clearly worded). The model has no web access and says when something may have changed. Questions work while recording and after; you can quote note blocks and attach pictures.

### Data and privacy

- Everything lives in `app/data/<talk-id>/`: `meta.json`, media, `transcript.jsonl`, `note.*.json`, `questions.json` and logs. `app/data/` is git-ignored.
- The server binds to `127.0.0.1` only; there are no accounts, cloud storage or telemetry.
- Audio is sent to Qianwen for transcription; text and question images are sent to DeepSeek through OpenCode Go. API keys stay in the local `app/.env`.

---

## Repository Map

| Path | What it is |
|---|---|
| `app/web/` | Current web app (React + TypeScript + Vite): Home, Talk, Intelligent UI renderer, liquid-glass WebGL layer, timeline rail, Q&A panel, recorder |
| `app/server/` | Local Node.js + TypeScript server: HTTP/WebSocket API, live recording, import jobs, note pipeline, agents, storage, settings, validation |
| `app/prompts/` | Prompts for live notes, final rewrite, proofread, fact-check, mishearings, Q&A and visual note rules |
| `app/web/preview.html` + `app/web/src/preview.tsx` | Lightweight preview (no WebGL/server) with live demo, final note and real-recording test |
| `app/experiments/intelligent-ui-playground/` | Standalone zero-dependency prototype for token streaming, sandboxing and the escape hatch |
| `skills/` | Intelligent UI lecture-note skill, format rules and the worked red-black-tree example |
| `docs/project/` | Group 9 course documents: plan, research, figures, final report, defense script and slides |
| `src/`, `public/`, `test/` | Early Taplog v0.7.0 browser-only exploration, kept for history only — not the current app |

---

## Models

| Job | Model |
|---|---|
| Live transcription | Qianwen `qwen-audio-3.1-asr-flash-streaming` |
| File transcription | Qianwen `qwen-audio-3.1-asr-flash-filetrans` |
| Live notes, final notes, questions | DeepSeek `deepseek-v4.1-flash` via OpenCode Go |

---

## Tests and Build

```bash
cd app/server && npm test        # server tests; no key or network needed
cd app/server && npm run typecheck
cd app/web && npm run build      # TypeScript check + production bundle
```

The server tests cover the stream format, writing order, the note while it is written, long-sentence cutting, settings, talk language, labels and people in drawings, misheard names, unsupported numbers, the block compiler and sandbox, and timeline links.

---

## Notes

- UI language is Chinese by default; add `?lang=en` (or `?lang=zh`). All UI words live in `app/web/src/lib/text.ts`.
- Note language follows the talk by default and can be set in Settings, along with detail level and the automatic final pass.
- On Windows, the liquid-glass shader compiles asynchronously; a plain CSS fallback appears until it is ready, and software WebGL renderers switch to the fallback automatically.
- The earlier Taplog v0.7.0 demo's built-in M1/M2 talks are fabricated and are never used as research data.

## License

Released under the [MIT License](./LICENSE).
