import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import {
  appendLog,
  fmtMs,
  readMeta,
  resolveNoteTimestamps,
  talkDir,
  updateMeta,
  writeNote,
} from "../store.js";
import { sanitizeUiSource, validateBlock } from "../validate.js";
import type {
  NoteBlock,
  NoteDocument,
  NoteSection,
  NoteSource,
  PlainItem,
  TalkPalette,
  TranscriptSentence,
} from "../types.js";
import type { LiveDraft } from "./live-notes-agent.js";
import { lastJsonStringFieldBefore, partialJsonStringFields } from "./stream-json.js";
import { plainText } from "../types.js";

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

const SavePlanParams = Type.Object({
  title: Type.String(),
  tags: Type.Optional(
    Type.Array(Type.String(), {
      minItems: 2,
      maxItems: 5,
      description: "2-5 short topic tags in the talk's language (1-3 words each), for finding the talk later",
    })
  ),
  lead: Type.String({ description: "1-2 natural framing sentences" }),
  colorCues: Type.String({ description: "Concrete color cues from this talk" }),
  palette: Type.Object({
    theme: Type.String(),
    themeSoft: Type.String(),
    c1: Type.String(),
    c1Soft: Type.String(),
    c2: Type.String(),
    c2Soft: Type.String(),
    c3: Type.String(),
    c3Soft: Type.String(),
  }),
  sections: Type.Array(
    Type.Object({
      id: Type.String(),
      title: Type.String(),
      blockOutline: Type.Array(
        Type.Object({
          id: Type.String(),
          title: Type.String(),
          visualType: Type.String(),
          oneLineRelation: Type.String(),
          sources: Type.Array(SourceSchema, { minItems: 1 }),
        })
      ),
    }),
    { minItems: 2 }
  ),
});

const PlainSchema = Type.Array(
  Type.Object({
    text: Type.String(),
    s: Type.Array(Type.Number(), { minItems: 2, maxItems: 2, description: "[startSentenceId, endSentenceId]" }),
  }),
  { minItems: 1, description: "2-4 plain text lines carrying the same facts as ui, each with its own sentence range" }
);

const SaveSectionParams = Type.Object({
  sectionId: Type.String(),
  blocks: Type.Array(
    Type.Object({
      id: Type.String(),
      title: Type.String(),
      topic: Type.Optional(
        Type.String({
          description:
            "The idea in 1-4 words (Chinese: at most 8 characters), in the talk's language, e.g. 'all-reduce' or 'data parallelism'. A label, not a sentence.",
        })
      ),
      ui: Type.String({
        description:
          "Intelligent UI source: Markdown + {{ JS }} + JSX primitives following visual-note-rules.md. Put s='start-end' citations on every visible part.",
      }),
      plain: PlainSchema,
      sources: Type.Array(SourceSchema, { minItems: 1 }),
    }),
    { minItems: 1 }
  ),
});

interface RewriteCheckpoint {
  model: string;
  plan?: {
    title: string;
    tags?: string[];
    lead: string;
    colorCues: string;
    palette: TalkPalette;
    sections: Array<{
      id: string;
      title: string;
      blockOutline: Array<{
        id: string;
        title: string;
        visualType: string;
        oneLineRelation: string;
        sources: NoteSource[];
      }>;
    }>;
  };
  completedSections: Record<
    string,
    { sectionCss?: string; blocks: NoteBlock[] }
  >;
}

export interface RewriteCallbacks {
  onProgress?: (stage: string, pct: number) => void;
  /** The plan, then each finished section, so the page can fill in while the rest is written. */
  onDraft?: (note: NoteDocument) => void;
  /** A section block's ui source while the model is still writing its tool arguments. */
  onStream?: (draft: LiveDraft) => void;
  /** A streamed block was committed (or abandoned): remove its draft. No id = remove all. */
  onStreamEnd?: (id?: string) => void;
  onStep?: (done: number, total: number) => void;
}

/** Each block object's id/title/topic/ui from the still-streaming `save_section_blocks` JSON. */
function partialSectionBlocks(raw: string): Array<{ id?: string; title?: string; topic?: string; ui: string }> {
  return partialJsonStringFields(raw, "ui").map((f) => ({
    id: lastJsonStringFieldBefore(raw, "id", f.keyIndex) ?? undefined,
    title: lastJsonStringFieldBefore(raw, "title", f.keyIndex) ?? undefined,
    topic: lastJsonStringFieldBefore(raw, "topic", f.keyIndex) ?? undefined,
    ui: f.value,
  }));
}

/** What the rewrite has so far: every section's title, and the blocks of finished sections. */
export function draftNote(talkId: string, sentences: TranscriptSentence[]): NoteDocument | null {
  try {
    const ckpt = JSON.parse(fs.readFileSync(path.join(talkDir(talkId), "rewrite-checkpoint.json"), "utf8")) as RewriteCheckpoint;
    return ckpt.plan ? assemble(ckpt, sentences, "draft") : null;
  } catch {
    return null;
  }
}

function assemble(ckpt: RewriteCheckpoint, sentences: TranscriptSentence[], version: NoteDocument["version"]): NoteDocument {
  const plan = ckpt.plan!;
  const range = (s: (typeof plan.sections)[0]) => {
    const ids = s.blockOutline.flatMap((b) => b.sources.flatMap((x) => x.sentences));
    return ids.length ? ([Math.min(...ids), Math.max(...ids)] as [number, number]) : undefined;
  };
  return resolveNoteTimestamps(
    {
      version,
      model: ckpt.model,
      generatedAt: new Date().toISOString(),
      title: plan.title,
      lead: plan.lead,
      colorCues: plan.colorCues,
      palette: plan.palette,
      sections: plan.sections.map((s) => ({
        id: s.id,
        title: s.title,
        sectionCss: ckpt.completedSections[s.id]?.sectionCss || "",
        ...(version === "draft" && !ckpt.completedSections[s.id] ? { pending: range(s) } : {}),
      })),
      blocks: plan.sections.flatMap((s) => ckpt.completedSections[s.id]?.blocks || []),
    },
    sentences
  );
}

export async function runFullRewriteAgent(
  talkId: string,
  sentences: TranscriptSentence[],
  liveNote: NoteDocument | null,
  overrideModel?: string,
  callbacks: RewriteCallbacks = {}
): Promise<NoteDocument> {
  const t0 = Date.now();
  const modelId = overrideModel || CONFIG.models.rewriteFinal;
  const { model, apiKey } = createPiModel(modelId);
  const fullRules = loadPrompt("visual-note-rules.md");
  const planSpec = loadPrompt("rewrite-plan.md");
  const sectionSpec = loadPrompt("rewrite-section.md");
  const validIds = new Set(sentences.map((s) => s.id));
  const checkpointPath = path.join(talkDir(talkId), "rewrite-checkpoint.json");

  let ckpt: RewriteCheckpoint = { model: modelId, completedSections: {} };
  if (fs.existsSync(checkpointPath)) {
    try {
      const loaded = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as RewriteCheckpoint;
      if (loaded.model === modelId) ckpt = loaded;
    } catch {}
  }
  const saveCkpt = () =>
    fs.writeFileSync(checkpointPath, JSON.stringify(ckpt, null, 2), "utf8");

  updateMeta(talkId, { status: "generating", errorMessage: undefined });
  const fmtLines = (arr: TranscriptSentence[]) =>
    arr.map((s) => `[#${s.id} ${fmtMs(s.startMs)}-${fmtMs(s.endMs)}] ${s.text}`).join("\n");

  // Stage 1: Pi Agent plans the full talk (reused from checkpoint if already completed; retries up to 3x)
  if (!ckpt.plan) {
    callbacks.onProgress?.("Planning talk sections, color cues & cross-time caveats...", 12);
    const liveRef =
      liveNote && liveNote.blocks.length > 0
        ? `\n\nLIVE-RECORDING NOTES FOR REFERENCE (reorganize freely):\n${liveNote.blocks
            .map((b) => `- ${b.title}: ${b.plain.map(plainText).join(" / ")}`)
            .join("\n")}`
        : "";

    for (let attempt = 1; attempt <= 3 && !ckpt.plan; attempt++) {
      const savePlanTool: AgentTool<typeof SavePlanParams> = {
        name: "save_talk_plan",
        label: "Save talk visual note plan",
        description:
          "Save the full-talk blueprint with theme palette, sections, and cross-time source ranges.",
        parameters: SavePlanParams,
        execute: async (_id, params) => {
          const errs: string[] = [];
          const seenBlockIds = new Set<string>();
          for (const sec of params.sections) {
            if (!sec.blockOutline || sec.blockOutline.length === 0) {
              errs.push(`Section ${sec.id} has empty blockOutline`);
              continue;
            }
            for (const b of sec.blockOutline) {
              if (seenBlockIds.has(b.id)) {
                errs.push(`Duplicate block id ${b.id}`);
              }
              seenBlockIds.add(b.id);
              for (const src of b.sources) {
                const [s, e] = src.sentences;
                if (!validIds.has(s) || !validIds.has(e) || s > e) {
                  errs.push(`Block ${b.id} has invalid sentence range [${s}, ${e}]`);
                }
              }
            }
          }
          if (errs.length > 0) {
            return {
              content: [
                {
                  type: "text",
                  text: `Invalid plan: ${errs.join("; ")}. Fix and call save_talk_plan again.`,
                },
              ],
              details: { ok: false, errs },
            };
          }
          ckpt.plan = {
            title: params.title,
            tags: params.tags?.map((t) => t.trim()).filter(Boolean).slice(0, 5),
            lead: params.lead,
            colorCues: params.colorCues,
            palette: params.palette,
            sections: params.sections.map((s) => ({
              id: s.id,
              title: s.title,
              blockOutline: s.blockOutline.map((b) => ({
                ...b,
                sources: b.sources as NoteSource[],
              })),
            })),
          };
          saveCkpt();
          return {
            content: [{ type: "text", text: `Saved plan with ${params.sections.length} sections.` }],
            details: { ok: true },
            terminate: true,
          };
        },
      };

      const planAgent = new Agent({
        initialState: {
          systemPrompt: `${fullRules}\n\n---\n\n${planSpec}\n\nCall the tool \`save_talk_plan\` with your complete blueprint.`,
          model,
          // Planning must not spend tens of seconds in invisible reasoning before the first section
          // can appear; the plan is a small blueprint and streams in fast with thinking off.
          thinkingLevel: "off",
          tools: [savePlanTool],
        },
        getApiKey: () => apiKey,
        sessionId: `rewrite-plan-${talkId}-a${attempt}`,
      });

      try {
        await planAgent.prompt(
          `Full numbered transcript (${sentences.length} sentences, valid IDs 1..${sentences.length}):\n${fmtLines(
            sentences
          )}${liveRef}\n\nCall save_talk_plan.`
        );
        await planAgent.waitForIdle();
        if (ckpt.plan) break;
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: {
            stage: "plan",
            attempt,
            error: planAgent.state.errorMessage || "Plan agent did not call save_talk_plan",
          },
        });
        if (attempt === 3) {
          throw new Error(
            planAgent.state.errorMessage || "Rewrite planning agent did not save a plan"
          );
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } catch (err: any) {
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: { stage: "plan", attempt, error: err?.message || String(err) },
        });
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  // Stage 2: Per-section Pi Agent with immediate validation & checkpointing (resumable + retry!)
  const plan = ckpt.plan!;
  const totalSections = plan.sections.length;
  // Give the talk its real name and tags as soon as the plan is known, not after every section.
  updateMeta(talkId, {
    ...(readMeta(talkId)?.titleByUser ? {} : { title: plan.title }),
    ...(plan.tags?.length ? { tags: plan.tags } : {}),
  });
  callbacks.onDraft?.(assemble(ckpt, sentences, "draft"));

  async function buildOneSection(secIdx: number): Promise<string[]> {
    const sec = plan.sections[secIdx];
    if (ckpt.completedSections[sec.id]) return [];

    const needed = new Set<number>();
    for (const b of sec.blockOutline) {
      for (const src of b.sources) {
        const [s, e] = src.sentences;
        for (let k = Math.max(1, s - 6); k <= Math.min(sentences.length, e + 6); k++) {
          needed.add(k);
        }
      }
    }
    const excerpt = sentences.filter((s) => needed.has(s.id));

    // Drafts emitted while this section's tool arguments stream in; each is removed once it is real.
    const streamedIds = new Set<string>();
    const indexIds = new Map<number, string>();
    const lastSent = new Map<string, { ui: string; at: number }>();
    const clearStreams = () => {
      if (!streamedIds.size) return;
      for (const id of streamedIds) callbacks.onStreamEnd?.(id);
      streamedIds.clear();
      indexIds.clear();
      lastSent.clear();
    };

    for (let attempt = 1; attempt <= 3; attempt++) {
      let saved = false;
      const saveSectionTool: AgentTool<typeof SaveSectionParams> = {
        name: "save_section_blocks",
        label: `Save section ${sec.id}`,
        description:
          "Validate and persist all visual blocks for this section.",
        parameters: SaveSectionParams,
        execute: async (_id, params) => {
          const errs: string[] = [];
          const built: NoteBlock[] = [];
          for (const b of params.blocks) {
            const cleanUi = sanitizeUiSource(b.ui || "");
            if (!cleanUi.trim()) {
              errs.push(`Block ${b.id}: ui must be non-empty Intelligent UI source`);
            }
            const blk: NoteBlock = {
              id: b.id,
              section: sec.id,
              title: b.title,
              topic: b.topic?.trim() || undefined,
              ui: cleanUi,
              plain: b.plain as PlainItem[],
              sources: b.sources as NoteSource[],
              rev: 1,
            };
            const bErrs = validateBlock(blk, validIds);
            if (bErrs.length) errs.push(`Block ${b.id}: ${bErrs.join(", ")}`);
            built.push(blk);
          }
          if (errs.length > 0) {
            appendLog(talkId, { kind: "rewrite", model: modelId, detail: { stage: `section:${sec.id}`, rejected: errs } });
            return {
              content: [
                {
                  type: "text",
                  text: `Validation errors detected:\n- ${errs.join(
                    "\n- "
                  )}\nPlease fix these issues and call save_section_blocks again.`,
                },
              ],
              details: { ok: false, errs },
            };
          }
          ckpt.completedSections[sec.id] = {
            sectionCss: "",
            blocks: built,
          };
          saveCkpt();
          saved = true;
          return {
            content: [{ type: "text", text: `Saved ${built.length} valid blocks for ${sec.id}.` }],
            details: { ok: true },
            terminate: true,
          };
        },
      };

      const secAgent = new Agent({
        initialState: {
          systemPrompt: `${fullRules}\n\n---\n\n${sectionSpec}\n\nCall \`save_section_blocks\` to save and validate this section.`,
          model,
          // Sections stream their Intelligent UI in a few seconds with thinking off; thinking first
          // added ~20 s of invisible reasoning before every block.
          thinkingLevel: "off",
          tools: [saveSectionTool],
        },
        getApiKey: () => apiKey,
        sessionId: `rewrite-${talkId}-${sec.id}-a${attempt}`,
      });

      let unsubscribe: (() => void) | null = null;
      try {
        unsubscribe = secAgent.subscribe((event) => {
          if (event.type !== "message_update") return;
          const ev = event.assistantMessageEvent;
          if (ev.type !== "toolcall_delta") return;
          const item = (ev.partial?.content?.[ev.contentIndex] as any) || null;
          if (!item || item.type !== "toolCall" || item.name !== "save_section_blocks") return;
          const blocks = partialSectionBlocks(String(item.partialArgs ?? ""));
          for (let i = 0; i < blocks.length; i++) {
            const b = blocks[i];
            if (!b.ui) continue;
            const outline = sec.blockOutline[i];
            const id = b.id || indexIds.get(i) || outline?.id || `${sec.id}-b${i + 1}`;
            const oldId = indexIds.get(i);
            if (oldId && oldId !== id) {
              streamedIds.delete(oldId);
              lastSent.delete(oldId);
              callbacks.onStreamEnd?.(oldId);
            }
            indexIds.set(i, id);
            const prev = lastSent.get(id);
            if (prev && prev.ui === b.ui) continue;
            const now = Date.now();
            if (prev && now - prev.at < 80) continue;
            lastSent.set(id, { ui: b.ui, at: now });
            streamedIds.add(id);
            callbacks.onStream?.({
              op: "add",
              id,
              sectionId: sec.id,
              title: b.title || outline?.title || sec.title,
              topic: b.topic || undefined,
              ui: b.ui,
              sources: outline?.sources,
            });
          }
        });
        await secAgent.prompt(
          `TALK THEME & PALETTE:\n${JSON.stringify(
            {
              title: plan.title,
              colorCues: plan.colorCues,
              palette: plan.palette,
            },
            null,
            2
          )}\n\nVALID SENTENCE ID RANGE: 1..${
            sentences.length
          }\n\nSECTION TO BUILD:\n${JSON.stringify(
            sec,
            null,
            2
          )}\n\nTRANSCRIPT EXCERPTS:\n${fmtLines(excerpt)}\n\nCall save_section_blocks now.`
        );
        await secAgent.waitForIdle();
        if (saved) return [...streamedIds];
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: {
            stage: `section:${sec.id}`,
            attempt,
            error: secAgent.state.errorMessage || "Section agent did not save valid blocks",
          },
        });
        clearStreams();
        if (attempt === 3) {
          throw new Error(
            secAgent.state.errorMessage || `Section ${sec.id} failed to save valid blocks`
          );
        }
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } catch (err: any) {
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: { stage: `section:${sec.id}`, attempt, error: err?.message || String(err) },
        });
        clearStreams();
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } finally {
        unsubscribe?.();
      }
    }
    return [];
  }

  // Two sections at a time so the upstream gateway never drops sockets. A free worker takes the next
  // section at once, in reading order, so the top of the note is ready first.
  let doneCount = Object.keys(ckpt.completedSections).length;
  callbacks.onStep?.(doneCount, totalSections);
  callbacks.onProgress?.(`Generating visual sections (${doneCount + 1}/${totalSections})...`, Math.round(20 + (doneCount / totalSections) * 70));
  let next = 0;
  const worker = async () => {
    while (next < totalSections) {
      const idx = next++;
      const streamed = await buildOneSection(idx);
      doneCount = Object.keys(ckpt.completedSections).length;
      callbacks.onStep?.(doneCount, totalSections);
      // Publish the committed blocks with the same ids as their streaming drafts first, then end the
      // drafts, so a block swaps in place instead of disappearing and popping back in.
      callbacks.onDraft?.(assemble(ckpt, sentences, "draft"));
      for (const id of streamed) callbacks.onStreamEnd?.(id);
      callbacks.onProgress?.(`Generated section ${doneCount}/${totalSections}`, Math.round(20 + (doneCount / totalSections) * 70));
    }
  };
  await Promise.all([worker(), worker()]);

  // Assemble final NoteDocument
  const sections: NoteSection[] = plan.sections.map((s) => ({
    id: s.id,
    title: s.title,
    sectionCss: ckpt.completedSections[s.id]?.sectionCss || "",
  }));
  const blocks: NoteBlock[] = plan.sections.flatMap(
    (s) => ckpt.completedSections[s.id]?.blocks || []
  );

  // Coverage report for log.jsonl
  const covered = new Set<number>();
  for (const b of blocks) {
    for (const src of b.sources) {
      for (let k = src.sentences[0]; k <= src.sentences[1]; k++) covered.add(k);
    }
  }
  const coveragePct = sentences.length
    ? Number(((covered.size / sentences.length) * 100).toFixed(1))
    : 0;

  const finalNote = resolveNoteTimestamps(
    {
      version: "final",
      model: modelId,
      generatedAt: new Date().toISOString(),
      title: plan.title,
      lead: plan.lead,
      colorCues: plan.colorCues,
      palette: plan.palette,
      sections,
      blocks,
    },
    sentences
  );

  writeNote(talkId, finalNote);
  updateMeta(talkId, {
    ...(readMeta(talkId)?.titleByUser ? {} : { title: plan.title }),
    ...(plan.tags?.length ? { tags: plan.tags } : {}),
    progress: undefined,
    status: "ready",
    hasFinalNote: true,
    errorMessage: undefined,
  });
  try {
    fs.unlinkSync(checkpointPath);
  } catch {}

  const durationMs = Date.now() - t0;
  appendLog(talkId, {
    kind: "rewrite",
    model: modelId,
    durationMs,
    detail: {
      sections: sections.length,
      blocks: blocks.length,
      coveragePct,
    },
  });
  callbacks.onProgress?.("Final visual notes ready", 100);
  return finalNote;
}
