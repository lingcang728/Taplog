import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, hasAiCredentials } from "../config.js";
import { appendLog, isSampleTalk, readNote, scopeKey, writeNote } from "../store.js";
import { plainText } from "../types.js";

const SaveTopics = Type.Object({
  topics: Type.Array(Type.Object({ id: Type.String(), topic: Type.String() }), { minItems: 1 }),
});

const running = new Set<string>();

/** True when a saved note has blocks without a topic, so the talk bar would fall back to long titles. */
export function needsTopics(talkId: string): boolean {
  return (["final", "frozen", "live"] as const).some((v) => readNote(talkId, v)?.blocks.some((b) => !b.topic));
}

/**
 * Notes written before blocks had a `topic` get one here: a few words per block, so the talk bar can say
 * "all-reduce" or "又提到 all-reduce" instead of "first explained 01:28". One short call per note.
 * Returns true when something was saved.
 */
export async function labelTopics(talkId: string): Promise<boolean> {
  if (isSampleTalk(talkId) || !hasAiCredentials()) return false;
  const runKey = scopeKey(talkId);
  if (running.has(runKey)) return false;
  running.add(runKey);
  let changed = false;
  try {
    for (const version of ["final", "frozen", "live"] as const) {
      const note = readNote(talkId, version);
      const missing = note?.blocks.filter((b) => !b.topic) ?? [];
      if (!note || !missing.length) continue;
      const known = [...new Set(note.blocks.map((b) => b.topic).filter(Boolean))];
      const { model, apiKey } = createPiModel(CONFIG.models.qa);
      let got: { id: string; topic: string }[] = [];
      const tool: AgentTool<typeof SaveTopics> = {
        name: "save_topics",
        label: "Save block topics",
        description: "Save one short topic per block.",
        parameters: SaveTopics,
        execute: async (_id, p) => {
          got = p.topics;
          return { content: [{ type: "text", text: "Saved." }], details: {}, terminate: true };
        },
      };
      const agent = new Agent({
        initialState: {
          systemPrompt:
            "You label the blocks of a note about a talk. For each block give its idea in 1-4 words " +
            "(Chinese: at most 8 characters), in the language of the block, such as \"all-reduce\" or \"data parallelism\". " +
            "A label, not a sentence; no punctuation at the end. Blocks about the same idea get the same label. " +
            "Answer only by calling save_topics once with every block id.",
          model,
          thinkingLevel: "low",
          tools: [tool],
        },
        getApiKey: () => apiKey,
        sessionId: `topics-${talkId}-${version}`,
      });
      const t0 = Date.now();
      await agent.prompt(
        (known.length ? `Labels already used: ${known.join(", ")}\n\n` : "") +
          missing.map((b) => `${b.id}: ${b.title} — ${b.plain.map(plainText).join(" / ")}`).join("\n")
      );
      await agent.waitForIdle();
      const byId = new Map(got.map((t) => [t.id, t.topic.trim().replace(/[.。]$/, "")]));
      let n = 0;
      for (const b of note.blocks) {
        const t = byId.get(b.id);
        if (!b.topic && t) (b.topic = t), n++;
      }
      appendLog(talkId, { kind: "rewrite", model: model.id, durationMs: Date.now() - t0, detail: { op: "topics", version, labelled: n, of: missing.length } });
      if (n) (writeNote(talkId, note), (changed = true));
    }
  } catch (e) {
    appendLog(talkId, { kind: "system", detail: { op: "topics", error: String((e as Error)?.message ?? e) } });
  } finally {
    running.delete(runKey);
  }
  return changed;
}
