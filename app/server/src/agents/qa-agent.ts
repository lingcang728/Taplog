import { Agent } from "@mariozechner/pi-agent-core";
import type { ImageContent } from "@mariozechner/pi-ai";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import { appendLog, fmtMs } from "../store.js";
import type { NoteDocument, ResolvedCitation, TranscriptSentence } from "../types.js";
import { plainText } from "../types.js";

export interface QaCallbacks {
  onThinkingDelta?: (delta: string) => void;
  onTextDelta?: (delta: string) => void;
}

export interface QaResult {
  answer: string;
  /** Note blocks the answer points to with [@block-id]. */
  blocks: string[];
  thinkingSummary: string;
  citations: ResolvedCitation[];
  model: string;
  usingFallbackModel: boolean;
  durationMs: number;
}

/** The model sometimes writes b-03 for b3. */
export const blockId = (raw: string) => raw.replace(/^b-?0*(\d+)$/, "b$1");

/** The sentences an answer points to: only numbers in brackets, [#12, #15]. A "#1" in a sentence or in code is not one. */
export const cited = (answer: string): number[] => [
  ...new Set([...answer.replace(/```[\s\S]*?(?:```|$)/g, "").matchAll(/\[#[^\]]*\]/g)].flatMap((g) => [...g[0].matchAll(/#(\d+)/g)].map((m) => Number(m[1])))),
];

export interface QaContext {
  /** Earlier questions and answers in this conversation, oldest first, so follow-ups make sense. */
  history?: { question: string; answer: string; blocks?: string[] }[];
  /** Ids of note blocks the listener pointed at. */
  blocks?: string[];
  /** Pictures that came with the question, such as a photo of a slide. */
  images?: ImageContent[];
  /** Asked while the talk is still going: the answer has to be very short. */
  live?: boolean;
}

export async function runQaAgent(
  talkId: string,
  question: string,
  sentences: TranscriptSentence[],
  note: NoteDocument | null,
  context: QaContext = {},
  callbacks: QaCallbacks = {}
): Promise<QaResult> {
  const t0 = Date.now();
  const requestedModelId = CONFIG.models.qa;
  const { model, apiKey, usingFallback } = createPiModel(requestedModelId);
  const modelId = model.id;
  const systemPrompt = loadPrompt("live-qa.md");

  const byId = new Map(sentences.map((s) => [s.id, s]));
  const transcriptBlock = sentences
    .map((s) => `[#${s.id} ${fmtMs(s.startMs)}-${fmtMs(s.endMs)}] ${s.text}`)
    .join("\n");

  const noteSummary =
    note && note.blocks.length > 0
      ? `\n\nEXISTING NOTE OUTLINE (for context only; cite transcript [#id] numbers):\n${note.blocks
          .map((b) => `- ${b.id} (${b.title}): ${b.plain.map(plainText).join(" / ")}`)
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

  const pointed = (context.blocks ?? [])
    .map((id) => note?.blocks.find((b) => b.id === id))
    .filter((b): b is NonNullable<typeof b> => !!b);
  const pointedBlock = pointed.length
    ? `\n\nTHE LISTENER POINTS AT THESE PARTS OF THE NOTE (the question is about them):\n${pointed
        .map((b) => {
          const ids = b.sources.map((s) => (s.sentences[0] === s.sentences[1] ? `#${s.sentences[0]}` : `#${s.sentences[0]}-#${s.sentences[1]}`));
          return `- ${b.id} "${b.title}" (transcript ${ids.join(", ") || "unknown"}): ${b.plain.map(plainText).join(" / ")}`;
        })
        .join("\n")}`
    : "";
  const earlier = (context.history ?? []).slice(-4);
  const earlierBlock = earlier.length
    ? `\n\nEARLIER IN THIS CONVERSATION (for follow-up questions):\n${earlier
        .map((t) => `Q: ${t.question}${t.blocks?.length ? ` [pointing at note blocks ${t.blocks.join(", ")}]` : ""}\nA: ${t.answer.replace(/\s+/g, " ").slice(0, 600)}`)
        .join("\n")}`
    : "";
  const pictures = context.images?.length ? `\n\n(${context.images.length} picture(s) attached to the question.)` : "";
  const length = context.live
    ? "\n\nThe talk is still going: answer in 1-3 short sentences, up to 4 if something has to be explained."
    : "\n\nThe talk is over: answer in up to about 6 sentences, up to about 9 if something has to be explained; use a short list only when the question asks for several things.";
  await agent.prompt(
    `Transcript so far (${sentences.length} sentences):\n${transcriptBlock}${noteSummary}${pointedBlock}${earlierBlock}${length}${pictures}\n\nToday is ${new Date().toLocaleDateString("sv")}.\n\nQuestion: ${question}`,
    context.images?.length ? context.images : undefined
  );
  await agent.waitForIdle();

  if (agent.state.errorMessage) {
    throw new Error(agent.state.errorMessage);
  }

  const citedIds = cited(answer).filter((id) => byId.has(id));
  const citations: ResolvedCitation[] = citedIds.map((id) => {
    const s = byId.get(id)!;
    return {
      sentenceId: s.id,
      startMs: s.startMs,
      endMs: s.endMs,
      text: s.text,
    };
  });

  const known = new Set(note?.blocks.map((b) => b.id) ?? []);
  const blocks = [...new Set([...answer.matchAll(/@([\w-]+)/g)].map((m) => blockId(m[1])).filter((id) => known.has(id)))];

  const durationMs = Date.now() - t0;
  appendLog(talkId, {
    kind: "qa",
    model: modelId,
    durationMs,
    detail: { question, citations: citedIds, blocks: context.blocks ?? [], images: context.images?.length ?? 0, followUp: earlier.length, thinkingChars: thinking.length },
  });

  return {
    answer: answer.trim(),
    blocks,
    thinkingSummary: thinking.trim(),
    citations,
    model: modelId,
    usingFallbackModel: usingFallback,
    durationMs,
  };
}
