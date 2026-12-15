import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel } from "../config.js";
import { appendLog, readNote, talkDir } from "../store.js";
import { plainText } from "../types.js";

const SaveQuestions = Type.Object({
  questions: Type.Array(Type.String(), { minItems: 3, maxItems: 3 }),
});

const running = new Map<string, Promise<string[]>>();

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
  const busy = running.get(talkId);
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
    appendLog(talkId, { kind: "qa", model: CONFIG.models.qa, durationMs: Date.now() - t0, detail: { op: "suggest", questions } });
    if (questions.length) fs.writeFileSync(file, JSON.stringify({ key, questions }, null, 2));
    return questions;
  })()
    .catch((e) => {
      appendLog(talkId, { kind: "system", detail: { op: "suggest", error: String((e as Error)?.message ?? e) } });
      return [] as string[];
    })
    .finally(() => running.delete(talkId));
  running.set(talkId, job);
  return job;
}
