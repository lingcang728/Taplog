# Talk notes prototype (Group 17)

A web app for one computer. It records or imports a talk, writes illustrated notes while the talk goes on, and plays the original sound when you right-click any part of the notes. Everything is stored in `app/data/` on this computer. The server only listens on `127.0.0.1`.

## Start

You need Node 22 or later, ffmpeg, and Google Chrome.

1. Copy `app/.env.example` to `app/.env` and fill in `QIANWEN_API_KEY` and `DEEPSEEK_API_KEY`. Never commit `.env`.
2. In the `app` folder, run `npm run setup` once, then `npm run dev`.
3. Open http://127.0.0.1:5173 in Chrome.

The interface is in Chinese for now. Open http://127.0.0.1:5173/?lang=en for English; `?lang=zh` switches back. All words are in `web/src/lib/text.ts`.

## Where things are

| Folder | What it does |
|---|---|
| `web/src/pages/` | Home (list, record, import) and Talk (recording and reading share this page) |
| `web/src/lib/recorder.ts` | Microphone, computer sound and screen; keeps unsent sound until the server has saved it |
| `web/src/lib/rail.ts` | Thumbnail, time bar and the lines between them |
| `web/src/lib/shape.ts` | Corners and capsules with continuous curvature |
| `server/src/live.ts` | One recording: saves sound, transcribes, adds notes, survives a restart |
| `web/src/ui/Ask.tsx` | The question panel, built on [assistant-ui](https://www.assistant-ui.com) (MIT) with our own styles |
| `server/src/agents/` | Live notes, the final rewrite, questions, suggested questions and block labels |
| `server/src/validate.ts` | Rules every generated block must pass |
| `prompts/` | Instructions for the models |

## Models

| Job | Model |
|---|---|
| Live transcription | Qianwen `qwen-audio-3.1-asr-flash-streaming` |
| Transcription of files | Qianwen `qwen-audio-3.1-asr-flash-filetrans` |
| Live notes, final notes and questions | DeepSeek `deepseek-v4.1-flash` through OpenCode Go (`DEEPSEEK_*` in `.env`) |

Sound is sent to Qianwen. Text, and pictures attached to a question, are sent to DeepSeek through OpenCode Go.
