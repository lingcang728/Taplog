import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import { appendLog, fmtMs, resolveNoteTimestamps, writeNote } from "../store.js";
import { validateBlock } from "../validate.js";
import type {
  NoteBlock,
  NoteDocument,
  NoteSection,
  NoteSource,
  TranscriptSentence,
} from "../types.js";

const SourceSchema = Type.Object({
  sentences: Type.Array(Type.Number(), {
    minItems: 2,
    maxItems: 2,
    description: "2-element array [startSentenceId, endSentenceId]",
  }),
  kind: Type.Union([
    Type.Literal("main"),
    Type.Literal("again"),
    Type.Literal("caveat"),
    Type.Literal("example"),
  ]),
});

const AddBlockParams = Type.Object({
  newSectionTitle: Type.Optional(
    Type.String({ description: "Provide ONLY if starting a new thematic section" })
  ),
  sectionId: Type.Optional(
    Type.String({ description: "Existing section ID (e.g. s1) to append into" })
  ),
  title: Type.String({ description: "Concise concept title matching talk language" }),
  html: Type.String({
    description:
      "Clean HTML/CSS visual block (tables, side-by-side comparison, bars, code diff, or concise SVG with viewBox). Follow visual-note-rules strictly.",
  }),
  plain: Type.Array(Type.String(), {
    minItems: 1,
    description: "2-4 plain text bullets equivalent in content to html",
  }),
  sources: Type.Array(SourceSchema, { minItems: 1 }),
});

const ReplaceBlockParams = Type.Object({
  targetBlockId: Type.String({ description: "Exact existing block ID to replace" }),
  reason: Type.String({
    description: "Short explanation of why the speaker explicitly contradicted/corrected this block",
  }),
  conflictSentences: Type.Array(Type.Number(), {
    minItems: 2,
    maxItems: 2,
    description: "2-element array [startSentenceId, endSentenceId] of the speaker's correction",
  }),
  title: Type.String(),
  html: Type.String(),
  plain: Type.Array(Type.String(), { minItems: 1 }),
  sources: Type.Array(SourceSchema, { minItems: 1 }),
});

const SkipRoundParams = Type.Object({
  reason: Type.String(),
});

export interface LiveNotesEvents {
  onBlockAdded?: (note: NoteDocument, block: NoteBlock) => void;
  onBlockReplaced?: (note: NoteDocument, block: NoteBlock, reason: string) => void;
  onStatus?: (status: "idle" | "generating" | "error", detail?: string) => void;
}

export class LiveNotesController {
  private talkId: string;
  private events: LiveNotesEvents;
  private note: NoteDocument;
  private running = false;
  private lastProcessedSentenceId = 0;
  private lastRoundTimeMs = 0;

  constructor(talkId: string, existingNote: NoteDocument | null, events: LiveNotesEvents) {
    this.talkId = talkId;
    this.events = events;
    this.note = existingNote ?? {
      version: "live",
      model: CONFIG.models.liveBlock,
      generatedAt: new Date().toISOString(),
      sections: [],
      blocks: [],
    };
    if (existingNote) {
      for (const b of existingNote.blocks) {
        for (const src of b.sources) {
          if (src.sentences[1] > this.lastProcessedSentenceId) {
            this.lastProcessedSentenceId = src.sentences[1];
          }
          if ((src.endMs ?? 0) > this.lastRoundTimeMs) {
            this.lastRoundTimeMs = src.endMs ?? 0;
          }
        }
      }
    }
  }

  getNote(): NoteDocument {
    return this.note;
  }

  shouldTrigger(sentences: TranscriptSentence[]): boolean {
    if (this.running || sentences.length === 0) return false;
    const latest = sentences[sentences.length - 1];
    const hasNew = latest.id > this.lastProcessedSentenceId;
    if (!hasNew) return false;
    const elapsedSinceLast = latest.endMs - this.lastRoundTimeMs;
    return elapsedSinceLast >= 115_000; // ~2 min per 软件开发计划 §5.2
  }

  async runRound(
    allSentences: TranscriptSentence[],
    force = false
  ): Promise<void> {
    if (this.running || allSentences.length === 0) return;
    const newSentences = allSentences.filter((s) => s.id > this.lastProcessedSentenceId);
    if (newSentences.length === 0 && !force) return;
    const chunk = newSentences.length > 0 ? newSentences : allSentences.slice(-10);
    if (chunk.length === 0) return;
    const prevContext = allSentences
      .filter((s) => s.id <= this.lastProcessedSentenceId)
      .slice(-4);

    this.running = true;
    this.events.onStatus?.("generating", `Processing ${chunk.length} new sentences...`);
    const t0 = Date.now();
    const validIds = new Set(allSentences.map((s) => s.id));
    const modelId = CONFIG.models.liveBlock;
    const { model, apiKey } = createPiModel(modelId);
    const visualRules = loadPrompt("visual-note-rules.md");

    let mutated = false;
    let replaceUsed = false;

    const addBlockTool: AgentTool<typeof AddBlockParams> = {
      name: "add_block",
      label: "Add live note block",
      description:
        "Append a new visual note block to the live notes. Use this for new concepts, examples, OR later caveats/qualifications (kind='caveat').",
      parameters: AddBlockParams,
      execute: async (_id, params) => {
        const nextId = `b${this.note.blocks.length + 1}`;
        let secId = params.sectionId;
        if (params.newSectionTitle || !secId || !this.note.sections.some((s) => s.id === secId)) {
          if (params.newSectionTitle || this.note.sections.length === 0) {
            secId = `s${this.note.sections.length + 1}`;
          } else {
            secId = this.note.sections[this.note.sections.length - 1].id;
          }
        }
        const candidate: NoteBlock = {
          id: nextId,
          section: secId,
          title: params.title,
          html: params.html,
          plain: params.plain,
          sources: params.sources as NoteSource[],
          rev: 1,
        };
        const errs = validateBlock(candidate, validIds);
        if (errs.length > 0) {
          return {
            content: [
              {
                type: "text",
                text: `Validation failed: ${errs.join("; ")}. Fix these issues and call add_block again (or omit invalid SVG/styles).`,
              },
            ],
            details: { ok: false, errs },
          };
        }
        if (!this.note.sections.some((s) => s.id === secId)) {
          const sec: NoteSection = {
            id: secId,
            title: params.newSectionTitle || params.title,
          };
          this.note.sections.push(sec);
        }
        this.note.blocks.push(candidate);
        this.note.generatedAt = new Date().toISOString();
        const resolved = resolveNoteTimestamps(this.note, allSentences);
        this.note = resolved;
        writeNote(this.talkId, resolved);
        mutated = true;
        const resolvedBlock = resolved.blocks[resolved.blocks.length - 1];
        this.events.onBlockAdded?.(resolved, resolvedBlock);
        appendLog(this.talkId, {
          kind: "live_note",
          model: modelId,
          durationMs: Date.now() - t0,
          detail: { op: "add", blockId: candidate.id, title: candidate.title },
        });
        return {
          content: [{ type: "text", text: `Added block ${candidate.id} to section ${secId}.` }],
          details: { ok: true, blockId: candidate.id },
          terminate: true,
        };
      },
    };

    const replaceBlockTool: AgentTool<typeof ReplaceBlockParams> = {
      name: "replace_block",
      label: "Replace conflicting block",
      description:
        "ONLY call when the speaker explicitly contradicts or corrects an earlier claim (max 1 per round). Never use for mere additions or caveats.",
      parameters: ReplaceBlockParams,
      execute: async (_id, params) => {
        if (replaceUsed) {
          return {
            content: [{ type: "text", text: "At most 1 block may be replaced per round." }],
            details: { ok: false },
          };
        }
        const idx = this.note.blocks.findIndex((b) => b.id === params.targetBlockId);
        if (idx === -1) {
          return {
            content: [{ type: "text", text: `Block ${params.targetBlockId} does not exist.` }],
            details: { ok: false },
          };
        }
        const oldBlock = this.note.blocks[idx];
        const updated: NoteBlock = {
          id: oldBlock.id,
          section: oldBlock.section,
          title: params.title,
          html: params.html,
          plain: params.plain,
          sources: params.sources as NoteSource[],
          rev: (oldBlock.rev || 1) + 1,
          updatedReason: params.reason,
        };
        const errs = validateBlock(updated, validIds);
        if (errs.length > 0) {
          return {
            content: [
              { type: "text", text: `Validation failed: ${errs.join("; ")}. Fix and retry.` },
            ],
            details: { ok: false, errs },
          };
        }
        this.note.blocks[idx] = updated;
        this.note.generatedAt = new Date().toISOString();
        const resolved = resolveNoteTimestamps(this.note, allSentences);
        this.note = resolved;
        writeNote(this.talkId, resolved);
        mutated = true;
        replaceUsed = true;
        const resolvedBlock = resolved.blocks[idx];
        this.events.onBlockReplaced?.(resolved, resolvedBlock, params.reason);
        appendLog(this.talkId, {
          kind: "live_note",
          model: modelId,
          durationMs: Date.now() - t0,
          detail: {
            op: "replace",
            targetBlockId: updated.id,
            reason: params.reason,
            conflictSentences: params.conflictSentences,
            previousBlock: oldBlock,
          },
        });
        return {
          content: [{ type: "text", text: `Replaced block ${updated.id} (rev ${updated.rev}).` }],
          details: { ok: true, blockId: updated.id },
          terminate: true,
        };
      },
    };

    const skipTool: AgentTool<typeof SkipRoundParams> = {
      name: "skip_round",
      label: "Skip filler segment",
      description: "Call when the new transcript segment has no substantive technical content.",
      parameters: SkipRoundParams,
      execute: async (_id, params) => {
        mutated = true;
        appendLog(this.talkId, {
          kind: "live_note",
          model: modelId,
          durationMs: Date.now() - t0,
          detail: { op: "none", reason: params.reason },
        });
        return {
          content: [{ type: "text", text: `Skipped round: ${params.reason}` }],
          details: { ok: true },
          terminate: true,
        };
      },
    };

    const systemPrompt = `${visualRules}

---
# Live Incremental Note Agent Instructions
You are updating live visual notes every ~2 minutes during a talk.
- Match the EXACT language of the talk transcript (English talk -> English notes; Chinese talk -> Chinese notes).
- You MUST call exactly ONE tool: \`add_block\`, \`replace_block\`, or \`skip_round\`.
- Earlier blocks are immutable unless the speaker explicitly corrects an earlier factual error. If the speaker adds conditions, trade-offs, or caveats later, use \`add_block\` with \`kind: "caveat"\` instead of replacing!
- Use clean HTML+CSS visuals (comparisons, tables, visual bars/cells, concise code snippets) or targeted inline SVG with \`viewBox\` (text >= 12px). Use CSS variables (\`--paper\`, \`--soft\`, \`--theme\`, \`--theme-soft\`, \`--caveat\`, \`--caveat-soft\`, \`--ink\`, \`--ink2\`, \`--muted\`, \`--line\`).`;

    try {
      const agent = new Agent({
        initialState: {
          systemPrompt,
          model,
          thinkingLevel: "low",
          tools: [addBlockTool, replaceBlockTool, skipTool],
        },
        getApiKey: () => apiKey,
        sessionId: `live-${this.talkId}`,
      });

      const outline = {
        sections: this.note.sections,
        blocks: this.note.blocks.map((b) => ({
          id: b.id,
          section: b.section,
          title: b.title,
          plain: b.plain,
        })),
      };

      const fmtList = (arr: TranscriptSentence[]) =>
        arr.map((s) => `[#${s.id} ${fmtMs(s.startMs)}-${fmtMs(s.endMs)}] ${s.text}`).join("\n");

      await agent.prompt(
        `EXISTING LIVE NOTE OUTLINE (do not modify untouched blocks):\n${JSON.stringify(
          outline,
          null,
          2
        )}\n\nPREVIOUS CONTEXT:\n${fmtList(prevContext) || "(start of talk)"}\n\nNEW TRANSCRIPT SEGMENT:\n${fmtList(
          chunk
        )}\n\nCall add_block, replace_block, or skip_round.`
      );
      await agent.waitForIdle();
      if (agent.state.errorMessage && !mutated) {
        throw new Error(agent.state.errorMessage);
      }

      this.lastProcessedSentenceId = chunk[chunk.length - 1].id;
      this.lastRoundTimeMs = chunk[chunk.length - 1].endMs;
      this.events.onStatus?.("idle", mutated ? "Updated" : "No changes");
    } catch (err: any) {
      this.events.onStatus?.("error", err?.message || String(err));
      appendLog(this.talkId, {
        kind: "live_note",
        model: modelId,
        durationMs: Date.now() - t0,
        detail: { op: "error", error: err?.message || String(err) },
      });
    } finally {
      this.running = false;
    }
  }
}
