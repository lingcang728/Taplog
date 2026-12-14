import { Agent } from "@mariozechner/pi-agent-core";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import { appendLog, fmtMs } from "../store.js";
import type { NoteDocument, ResolvedCitation, TranscriptSentence } from "../types.js";

export interface QaCallbacks {
  onThinkingDelta?: (delta: string) => void;
  onTextDelta?: (delta: string) => void;
}

export interface QaResult {
  answer: string;
  thinkingSummary: string;
  citations: ResolvedCitation[];
  model: string;
  durationMs: number;
}

export async function runQaAgent(
  talkId: string,
  question: string,
  sentences: TranscriptSentence[],
  note: NoteDocument | null,
  callbacks: QaCallbacks = {}
): Promise<QaResult> {
  const t0 = Date.now();
  const modelId = CONFIG.models.qa;
  const { model, apiKey } = createPiModel(modelId);
  const systemPrompt = loadPrompt("live-qa.md");

  const byId = new Map(sentences.map((s) => [s.id, s]));
  const transcriptBlock = sentences
    .map((s) => `[#${s.id} ${fmtMs(s.startMs)}-${fmtMs(s.endMs)}] ${s.text}`)
    .join("\n");

  const noteSummary =
    note && note.blocks.length > 0
      ? `\n\nEXISTING NOTE OUTLINE (for context only; cite transcript [#id] numbers):\n${note.blocks
          .map((b) => `- ${b.id} (${b.title}): ${b.plain.join(" / ")}`)
          .join("\n")}`
      : "";

  const agent = new Agent({
    initialState: {
      systemPrompt,
      model,
      thinkingLevel: "low",
      tools: [],
    },
    getApiKey: () => apiKey,
    sessionId: `qa-${talkId}`,
  });

  let thinking = "";
  let answer = "";

  agent.subscribe((ev) => {
    if (ev.type === "message_update") {
      const ae = ev.assistantMessageEvent;
      if (ae.type === "thinking_delta") {
        thinking += ae.delta;
        callbacks.onThinkingDelta?.(ae.delta);
      } else if (ae.type === "text_delta") {
        answer += ae.delta;
        callbacks.onTextDelta?.(ae.delta);
      }
    }
  });

  await agent.prompt(
    `Transcript so far (${sentences.length} sentences):\n${transcriptBlock}${noteSummary}\n\nQuestion: ${question}`
  );
  await agent.waitForIdle();

  if (agent.state.errorMessage) {
    throw new Error(agent.state.errorMessage);
  }

  const citedIds: number[] = [];
  for (const m of answer.matchAll(/#(\d+)(?:\s*[-–—]\s*#?(\d+))?/g)) {
    const startId = Number(m[1]);
    if (!citedIds.includes(startId) && byId.has(startId)) citedIds.push(startId);
    if (m[2]) {
      const endId = Number(m[2]);
      if (!citedIds.includes(endId) && byId.has(endId)) citedIds.push(endId);
    }
  }
  const citations: ResolvedCitation[] = citedIds.map((id) => {
    const s = byId.get(id)!;
    return {
      sentenceId: s.id,
      startMs: s.startMs,
      endMs: s.endMs,
      text: s.text,
    };
  });

  const durationMs = Date.now() - t0;
  appendLog(talkId, {
    kind: "qa",
    model: modelId,
    durationMs,
    detail: { question, citations: citedIds, thinkingChars: thinking.length },
  });

  return {
    answer: answer.trim(),
    thinkingSummary: thinking.trim(),
    citations,
    model: modelId,
    durationMs,
  };
}
