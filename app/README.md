# Traceable Visual Notes — Local Prototype (`app/`)

Desktop web app (`app/web`, React + Vite + TypeScript) + local backend (`app/server`, Node + TypeScript + Pi Agent `@mariozechner/pi-agent-core` / `@mariozechner/pi-ai`), listening strictly on `127.0.0.1`.

## Quick Start

1. Ensure `app/.env` exists locally (copied from `app/.env.example`, git-ignored) with `QIANWEN_API_KEY` and `DEEPSEEK_API_KEY`.
2. Start backend (`127.0.0.1:8787`):
   ```bash
   cd app/server && npm run start
   ```
3. Start frontend (`127.0.0.1:5173`):
   ```bash
   cd app/web && npm run dev
   ```
4. Open `http://127.0.0.1:5173` in Google Chrome.

## Model Routing (`app/.env`)
- **Real-time ASR (recording)**: Qianwen `qwen-audio-3.1-asr-flash-streaming`
- **Imported file ASR**: Qianwen `qwen-audio-3.1-asr-flash-filetrans`
- **Live & Review Q&A (thinking enabled)**: Direct DeepSeek `deepseek-flash` (DeepSeek-V4.1-Flash-1017)
- **Live Incremental Notes ("边录边长")**: Direct DeepSeek `deepseek-flash` via Pi Agent tool calling (`add_block` / `replace_block` / `skip_round`)
- **Post-Talk Full Rewrite**: Qianwen `MiniMax/MiniMax-M4` via Pi Agent multi-step tool calling (`save_talk_plan` / `save_section_blocks`) with per-section checkpointing and full `app/prompts/visual-note-rules.md` (`wetype-visual-note` + `classroom-visual-note`).
