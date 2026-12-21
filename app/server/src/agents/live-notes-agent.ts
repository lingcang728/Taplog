import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import { appendLog, fmtMs, resolveNoteTimestamps, writeNote } from "../store.js";
import { sanitizeUiSource, validateBlock } from "../validate.js";
import type {
  NoteBlock,
  NoteDocument,
  NoteSection,
  NoteSource,
  PlainItem,
  TranscriptSentence,
} from "../types.js";
import { plainText } from "../types.js";
import { partialJsonStringField } from "./stream-json.js";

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

const PlainSchema = Type.Array(
  Type.Object({
    text: Type.String(),
    s: Type.Array(Type.Number(), { minItems: 2, maxItems: 2, description: "[startSentenceId, endSentenceId]" }),
  }),
  { minItems: 1, description: "2-4 plain text lines carrying the same facts as ui, each with its own sentence range" }
);

const AddBlockParams = Type.Object({
  newSectionTitle: Type.Optional(
    Type.String({ description: "Provide ONLY if starting a new thematic section" })
  ),
  sectionId: Type.Optional(
    Type.String({ description: "Existing section ID (e.g. s1) to append into" })
  ),
  title: Type.String({ description: "Concise concept title matching talk language" }),
  topic: Type.Optional(
    Type.String({
      description:
        "The idea in 1-4 words (Chinese: at most 8 characters), in the talk's language, e.g. 'all-reduce' or 'data parallelism'. A label, not a sentence.",
    })
  ),
  ui: Type.String({
    description:
      "Intelligent UI source: Markdown + {{ JS }} + JSX primitives; s='start-end' citations on every visible part.",
  }),
  plain: PlainSchema,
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
  topic: Type.Optional(
    Type.String({
      description:
        "The idea in 1-4 words (Chinese: at most 8 characters), in the talk's language, e.g. 'all-reduce' or 'data parallelism'. A label, not a sentence.",
    })
  ),
  ui: Type.String({
    description:
      "Intelligent UI source: Markdown + {{ JS }} + JSX primitives; s='start-end' citations on every visible part.",
  }),
  plain: PlainSchema,
  sources: Type.Array(SourceSchema, { minItems: 1 }),
});

const SkipRoundParams = Type.Object({
  reason: Type.String(),
});

export interface LiveDraft {
  op: "add" | "replace";
  id: string;
  sectionId: string;
  sectionTitle?: string;
  title: string;
  topic?: string;
  ui: string;
  /** Where this streaming block comes from, so the right-hand overview can connect it live. */
  sources?: NoteSource[];
}

export interface LiveNotesEvents {
  onBlockAdded?: (note: NoteDocument, block: NoteBlock) => void;
  onBlockReplaced?: (note: NoteDocument, block: NoteBlock, reason: string) => void;
  /** A block's ui source is still streaming in from the model (not validated/saved yet). */
  onStream?: (draft: LiveDraft) => void;
  onStreamEnd?: (id?: string) => void;
  onStatus?: (status: "idle" | "generating" | "error", detail?: string) => void;
}

export class LiveNotesController {
  private talkId: string;
  private events: LiveNotesEvents;
  private note: NoteDocument;
  private active = 0;
  private lastProcessedSentenceId = 0;
  private lastRoundTimeMs = 0;
  private failures = 0;
  private retryAt = 0;
  private blockSeq = 0;
  private sectionSeq = 0;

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
        const bm = /^b(\d+)$/.exec(b.id);
        if (bm) this.blockSeq = Math.max(this.blockSeq, Number(bm[1]));
        for (const src of b.sources) {
          if (src.sentences[1] > this.lastProcessedSentenceId) {
            this.lastProcessedSentenceId = src.sentences[1];
          }
          if ((src.endMs ?? 0) > this.lastRoundTimeMs) {
            this.lastRoundTimeMs = src.endMs ?? 0;
          }
        }
      }
      for (const s of existingNote.sections) {
        const sm = /^s(\d+)$/.exec(s.id);
        if (sm) this.sectionSeq = Math.max(this.sectionSeq, Number(sm[1]));
        if (s.title) this.sectionTitles.add(s.title.trim());
      }
    }
  }
  private sectionTitles = new Set<string>();

  getNote(): NoteDocument {
    return this.note;
  }

  hasPending(sentences: TranscriptSentence[]): boolean {
    return sentences.length > 0 && sentences[sentences.length - 1].id > this.lastProcessedSentenceId;
  }

  async waitForIdle(): Promise<void> {
    while (this.active > 0) await new Promise((r) => setTimeout(r, 60));
  }

  shouldTrigger(sentences: TranscriptSentence[]): boolean {
    if (this.active >= 2 || sentences.length === 0 || Date.now() < this.retryAt) return false;
    const latest = sentences[sentences.length - 1];
    const hasNew = latest.id > this.lastProcessedSentenceId;
    if (!hasNew) return false;
    const elapsedSinceLast = latest.endMs - this.lastRoundTimeMs;
    // The first block comes early (about ten seconds in) so a short recording still gets live UI;
    // later ones cover about 45 seconds each.
    return elapsedSinceLast >= (this.note.blocks.length ? 45_000 : 10_000);
  }

  async runRound(
    allSentences: TranscriptSentence[],
    force = false,
    /** Cap the new material per block (used while file transcription streams in). */
    maxNewMs?: number
  ): Promise<void> {
    if (allSentences.length === 0) return;
    const newSentences = allSentences.filter((s) => s.id > this.lastProcessedSentenceId);
    if (newSentences.length === 0 && !force) return;
    let chunk = newSentences.length > 0 ? newSentences : allSentences.slice(-10);
    if (maxNewMs && maxNewMs > 0 && chunk.length > 1) {
      const from = chunk[0].startMs;
      const limited = chunk.filter((s) => s.endMs - from <= maxNewMs);
      chunk = limited.length ? limited : chunk.slice(0, 1);
    }
    if (chunk.length === 0) return;
    const prevContext = allSentences
      .filter((s) => s.id <= this.lastProcessedSentenceId)
      .slice(-4);

    // Claim this chunk immediately so another parallel worker takes the next one instead of the
    // same text (duplicate cards), and reserve its block id up front.
    this.active++;
    const reservedId = `b${++this.blockSeq}`;
    const lastChunk = chunk[chunk.length - 1];
    this.lastProcessedSentenceId = Math.max(this.lastProcessedSentenceId, lastChunk.id);
    this.lastRoundTimeMs = Math.max(this.lastRoundTimeMs, lastChunk.endMs);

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
        const nextId = reservedId;
        const cleanSectionTitle = (params.newSectionTitle || "").trim();
        let secId = params.sectionId;
        if (cleanSectionTitle) {
          const same = this.note.sections.find((s) => s.title.trim() === cleanSectionTitle);
          secId = same ? same.id : `s${++this.sectionSeq}`;
        } else if (!secId || !this.note.sections.some((s) => s.id === secId)) {
          if (this.note.sections.length === 0) secId = `s${++this.sectionSeq}`;
          else secId = this.note.sections[this.note.sections.length - 1].id;
        }
        const cleanUi = sanitizeUiSource(params.ui);
        const candidate: NoteBlock = {
          id: nextId,
          section: secId!,
          title: params.title,
          topic: params.topic?.trim() || undefined,
          ui: cleanUi,
          plain: params.plain as PlainItem[],
          sources: params.sources as NoteSource[],
          rev: 1,
        };
        const errs = validateBlock(candidate, validIds);
        if (errs.length > 0) {
          return {
            content: [
              {
                type: "text",
                text: `Validation failed: ${errs.join("; ")}. Fix these issues and call add_block again.`,
              },
            ],
            details: { ok: false, errs },
          };
        }
        if (!this.note.sections.some((s) => s.id === secId)) {
          const sec: NoteSection = {
            id: secId!,
            title: cleanSectionTitle || params.title,
          };
          this.note.sections.push(sec);
          this.sectionTitles.add(sec.title.trim());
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
          topic: params.topic?.trim() || undefined,
          ui: sanitizeUiSource(params.ui),
          plain: params.plain as PlainItem[],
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

    let skipRefused = false;
    const skipTool: AgentTool<typeof SkipRoundParams> = {
      name: "skip_round",
      label: "Skip filler segment",
      description:
        "Only call when the new transcript is pure silence/noise or a lone greeting/thanks with no event, request, fact, observation or question. Never skip casual conversation, app/device tests, troubleshooting or non-technical talk.",
      parameters: SkipRoundParams,
      execute: async (_id, params) => {
        // The live note must not stay empty because the speaker is chatting or testing an app
        // instead of giving a technical lecture: force one real block first.
        if (this.note.blocks.length === 0 && !skipRefused) {
          skipRefused = true;
          return {
            content: [
              {
                type: "text",
                text: "The live note is still empty. Do not call skip_round yet: call add_block to capture what was just said (what happened, what was requested, what was observed or what failed).",
              },
            ],
            details: { ok: false },
          };
        }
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
You are updating live visual notes about every 45 seconds during a talk.
- Speak the same language as the talk transcript (English talk -> English notes; Chinese talk -> Chinese notes).
- You MUST call exactly ONE tool: \`add_block\`, \`replace_block\`, or \`skip_round\`.
- Draw the actual content of whatever is being said. It does not have to be a technical lecture: a conversation, an app/device test, observations, failures, requests, or a question all become blocks too. Only skip a segment that is pure silence/noise or a lone greeting with nothing to record.
- Earlier blocks are immutable unless the speaker explicitly corrects an earlier factual error. If the speaker adds conditions, trade-offs, or caveats later, use \`add_block\` with \`kind: "caveat"\` instead of replacing!
- Only write numbers the speaker said. Never fill a chart with a guessed value such as 100%.
- Keep one block small enough to see at a glance: one figure, and a title of at most about 8 words without a colon.
- Give every block a \`topic\`: the idea in 1-4 words (Chinese: at most 8 characters), such as "all-reduce". The talk bar shows it, so a later mention of the same idea should use the same topic.
- Write each block's \`ui\` in Intelligent UI format (see visual-note-rules.md): top-level Markdown + \`{{ JS }}\` blocks + JSX primitives. Never write raw HTML, CSS, \`<style>\` tags, or custom SVG markup. Put \`s="start-end"\` on every visible part (paragraphs, cards, steps, Svg, Code, and each Table row as \`{ cells: [...], s: "..." }\`); use \`k="caveat"\` for later qualifications. Use palette tone/color tokens, not hex colors.`;

    let unsubscribe: (() => void) | null = null;
    let streamDraftId = reservedId;
    try {
      const agent = new Agent({
        initialState: {
          systemPrompt,
          model,
          // Thinking only delays the first drawn block: with it off the ui arguments start streaming
          // in seconds instead of after ~20 s of invisible reasoning.
          thinkingLevel: "off",
          tools: [addBlockTool, replaceBlockTool, skipTool],
        },
        getApiKey: () => apiKey,
        sessionId: `live-${this.talkId}`,
      });

      // Compile and draw a block while the model is still writing its tool arguments.
      let lastStreamAt = 0;
      unsubscribe = agent.subscribe((event) => {
        if (event.type !== "message_update") return;
        const ev = event.assistantMessageEvent;
        if (ev.type !== "toolcall_delta") return;
        const item = (ev.partial?.content?.[ev.contentIndex] as any) || null;
        if (!item || item.type !== "toolCall") return;
        const toolName = String(item.name || "");
        if (toolName !== "add_block" && toolName !== "replace_block") return;
        const raw = String(item.partialArgs ?? "");
        const ui = partialJsonStringField(raw, "ui");
        if (ui === null) return;
        const now = Date.now();
        if (now - lastStreamAt < 40) return;
        lastStreamAt = now;
        const title = partialJsonStringField(raw, "title") ?? "";
        const topic = partialJsonStringField(raw, "topic") ?? undefined;
        if (toolName === "replace_block") {
          const target = partialJsonStringField(raw, "targetBlockId");
          if (!target) return;
          const old = this.note.blocks.find((b) => b.id === target);
          if (!old) return;
          streamDraftId = target;
          this.events.onStream?.({
            op: "replace",
            id: target,
            sectionId: old.section,
            title: title || old.title,
            topic: topic || old.topic,
            ui,
            sources: old.sources,
          });
        } else {
          const parsedSection = partialJsonStringField(raw, "sectionId") ?? undefined;
          const newSectionTitle = partialJsonStringField(raw, "newSectionTitle") ?? undefined;
          let secId = parsedSection;
          if (newSectionTitle || !secId || !this.note.sections.some((s) => s.id === secId)) {
            if (newSectionTitle || this.note.sections.length === 0) secId = `s${this.note.sections.length + 1}`;
            else secId = this.note.sections[this.note.sections.length - 1].id;
          }
          const sectionTitle = newSectionTitle || (this.note.sections.length === 0 ? title : undefined);
          this.events.onStream?.({
            op: "add",
            id: reservedId,
            sectionId: secId || "s1",
            sectionTitle,
            title,
            topic,
            ui,
            sources: [{ sentences: [chunk[0].id, chunk[chunk.length - 1].id], kind: "main" }],
          });
        }
      });

      const outline = {
        sections: this.note.sections,
        blocks: this.note.blocks.map((b) => ({
          id: b.id,
          section: b.section,
          title: b.title,
          plain: b.plain.map(plainText),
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

      this.failures = 0;
      this.events.onStatus?.("idle", mutated ? "Updated" : "No changes");
    } catch (err: any) {
      this.failures++;
      this.retryAt = Date.now() + 15_000;
      this.events.onStatus?.(this.failures >= 2 ? "error" : "idle", err?.message || String(err));
      appendLog(this.talkId, {
        kind: "live_note",
        model: modelId,
        durationMs: Date.now() - t0,
        detail: { op: "error", error: err?.message || String(err) },
      });
    } finally {
      unsubscribe?.();
      this.events.onStreamEnd?.(streamDraftId);
      this.active = Math.max(0, this.active - 1);
    }
  }
}
