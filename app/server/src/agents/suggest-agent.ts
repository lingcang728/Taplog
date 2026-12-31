import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, hasAiCredentials } from "../config.js";
import { appendLog, isSampleTalk, readNote, scopeKey, talkDir } from "../store.js";
import { plainText } from "../types.js";

const SaveQuestions = Type.Object({
  questions: Type.Array(Type.String(), { minItems: 3, maxItems: 3 }),
});

const SaveFollowup = Type.Object({
  question: Type.String(),
});

const running = new Map<string, Promise<string[]>>();
const sampleCache = new Map<string, { key: string; questions: string[] }>();

/**
 * Three questions a listener might ask about this talk, shown in the empty question panel so people
 * see what they can ask. Written once per version of the note and kept next to it.
 */
export function suggestQuestions(talkId: string): Promise<string[]> {
  const note = readNote(talkId, "frozen") || readNote(talkId, "final") || readNote(talkId, "live");
  if (!note?.blocks.length) return Promise.resolve([]);
  const key = `${note.version}:${note.blocks.length}:${note.blocks.map((b) => b.rev).join(".")}`;
  const file = path.join(talkDir(talkId), "suggestions.json");
  try {
    const kept = JSON.parse(fs.readFileSync(file, "utf8"));
    if (kept.key === key && Array.isArray(kept.questions)) return Promise.resolve(kept.questions);
  } catch {
    // Not written yet.
  }
  const sample = isSampleTalk(talkId);
  if (sample) {
    const cached = sampleCache.get(talkId);
    if (cached?.key === key) return Promise.resolve(cached.questions);
  }
  if (!hasAiCredentials()) return Promise.resolve([]);
  const runKey = scopeKey(talkId);
  const busy = running.get(runKey);
  if (busy) return busy;
  const job = (async () => {
    const { model, apiKey } = createPiModel(CONFIG.models.qa);
    let got: string[] = [];
    const tool: AgentTool<typeof SaveQuestions> = {
      name: "save_questions",
      label: "Save questions",
      description: "Save three questions.",
      parameters: SaveQuestions,
      execute: async (_id, p) => {
        got = p.questions;
        return { content: [{ type: "text", text: "Saved." }], details: {}, terminate: true };
      },
    };
    const agent = new Agent({
      initialState: {
        systemPrompt:
          "You read the outline of a note about a talk and write three questions a listener might ask about it afterwards. " +
          "Each question is short (Chinese: at most 18 characters; English: at most 10 words), in the language of the note, " +
          "names a concrete idea from the talk, and can be answered from the talk. Mix kinds: one 'why', one 'how' or 'what is the difference', " +
          "one that connects two ideas. No yes/no questions. Answer only by calling save_questions once.",
        model,
        thinkingLevel: "low",
        tools: [tool],
      },
      getApiKey: () => apiKey,
      sessionId: `suggest-${talkId}`,
    });
    const t0 = Date.now();
    await agent.prompt(note.blocks.map((b) => `- ${b.topic ?? b.title}: ${b.title} — ${b.plain.map(plainText).join(" / ")}`).join("\n"));
    await agent.waitForIdle();
    const questions = got.map((q) => q.trim()).filter(Boolean).slice(0, 3);
    appendLog(talkId, { kind: "qa", model: model.id, durationMs: Date.now() - t0, detail: { op: "suggest", questions } });
    if (questions.length) {
      if (sample) sampleCache.set(talkId, { key, questions });
      else fs.writeFileSync(file, JSON.stringify({ key, questions }, null, 2));
    }
    return questions;
  })()
    .catch((e) => {
      appendLog(talkId, { kind: "system", detail: { op: "suggest", error: String((e as Error)?.message ?? e) } });
      return [] as string[];
    })
    .finally(() => running.delete(runKey));
  running.set(runKey, job);
  return job;
}

/**
 * Predict one very short natural follow-up question after an answer, shown as a ghost TAB-completion
 * hint in the composer. Kept short so it fits comfortably inside one line of the input box.
 */
export async function predictFollowup(talkId: string, question: string, answer: string): Promise<string> {
  if (!question.trim() || !answer.trim()) return "";
  const note = readNote(talkId, "frozen") || readNote(talkId, "final") || readNote(talkId, "live");
  const outline = note?.blocks.slice(0, 12).map((b) => `- ${b.topic ?? b.title}: ${b.title}`).join("\n") ?? "";
  try {
    const { model, apiKey } = createPiModel(CONFIG.models.qa);
    let got = "";
    const tool: AgentTool<typeof SaveFollowup> = {
      name: "save_followup",
      label: "Save follow-up",
      description: "Save one very short predicted follow-up question.",
      parameters: SaveFollowup,
      execute: async (_id, p) => {
        got = p.question;
        return { content: [{ type: "text", text: "Saved." }], details: {}, terminate: true };
      },
    };
    const agent = new Agent({
      initialState: {
        systemPrompt:
          "Predict the single most natural next question the user might ask right after this Q&A turn. " +
          "Match the language of the user's question. " +
          "Keep it VERY short so it fits in a compact input box: Chinese at most 13 characters, English at most 6 words. " +
          "Be specific to what was just discussed, a related point in the talk, or the background to it. No quotes or numbering. " +
          "Answer only by calling save_followup once.",
        model,
        thinkingLevel: "low",
        tools: [tool],
      },
      getApiKey: () => apiKey,
      sessionId: `followup-${talkId}-${Date.now()}`,
    });
    const t0 = Date.now();
    await agent.prompt(
      `${outline ? `Talk outline:\n${outline}\n\n` : ""}User asked: ${question.slice(0, 200)}\nAssistant answered: ${answer.slice(0, 600)}`,
    );
    await agent.waitForIdle();
    const cleaned = got.trim().replace(/^["'“「]+|["'”」]+$/g, "");
    appendLog(talkId, { kind: "qa", model: model.id, durationMs: Date.now() - t0, detail: { op: "followup", question: cleaned } });
    return cleaned;
  } catch {
    return "";
  }
}
