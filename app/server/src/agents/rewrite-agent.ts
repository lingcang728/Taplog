import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import {
  appendLog,
  fmtMs,
  resolveNoteTimestamps,
  talkDir,
  updateMeta,
  writeNote,
} from "../store.js";
import { validateBlock, validateSectionCss } from "../validate.js";
import type {
  NoteBlock,
  NoteDocument,
  NoteSection,
  NoteSource,
  TalkPalette,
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

const SavePlanParams = Type.Object({
  kicker: Type.String({ description: "Short domain kicker tag, e.g. DISTRIBUTED ML · TENSORFLOW" }),
  title: Type.String(),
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
    themeDark: Type.Optional(Type.String()),
    themeSoftDark: Type.Optional(Type.String()),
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

const SaveSectionParams = Type.Object({
  sectionId: Type.String(),
  sectionCss: Type.Optional(
    Type.String({ description: "Optional custom CSS scoped strictly under .sec-<sectionId>" })
  ),
  blocks: Type.Array(
    Type.Object({
      id: Type.String(),
      title: Type.String(),
      html: Type.String({
        description:
          "Diagram-first HTML/CSS/SVG following visual-note-rules.md. Wrap visuals in <figure class='fig' data-visual-type='...' data-visual-relation='...' data-visual-source='...'>.",
      }),
      plain: Type.Array(Type.String(), { minItems: 1 }),
      sources: Type.Array(SourceSchema, { minItems: 1 }),
    }),
    { minItems: 1 }
  ),
});

interface RewriteCheckpoint {
  model: string;
  plan?: {
    kicker: string;
    title: string;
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
    { sectionCss: string; blocks: NoteBlock[] }
  >;
}

export interface RewriteCallbacks {
  onProgress?: (stage: string, pct: number) => void;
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
  const { model, apiKey, isMiniMax } = createPiModel(modelId);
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
            .map((b) => `- ${b.title}: ${b.plain.join(" / ")}`)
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
            kicker: params.kicker,
            title: params.title,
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
          thinkingLevel: isMiniMax ? "low" : "low",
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

  async function buildOneSection(secIdx: number): Promise<void> {
    const sec = plan.sections[secIdx];
    if (ckpt.completedSections[sec.id]) return;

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

    for (let attempt = 1; attempt <= 3; attempt++) {
      let saved = false;
      const saveSectionTool: AgentTool<typeof SaveSectionParams> = {
        name: "save_section_blocks",
        label: `Save section ${sec.id}`,
        description:
          "Validate and persist all visual blocks and scoped CSS for this section.",
        parameters: SaveSectionParams,
        execute: async (_id, params) => {
          const errs: string[] = [...validateSectionCss(params.sectionCss)];
          const built: NoteBlock[] = [];
          for (const b of params.blocks) {
            if (!b.html || !b.html.trim()) {
              errs.push(`Block ${b.id}: html must be non-empty visual markup`);
            }
            const blk: NoteBlock = {
              id: b.id,
              section: sec.id,
              title: b.title,
              html: b.html,
              plain: b.plain,
              sources: b.sources as NoteSource[],
              rev: 1,
            };
            const bErrs = validateBlock(blk, validIds);
            if (bErrs.length) errs.push(`Block ${b.id}: ${bErrs.join(", ")}`);
            built.push(blk);
          }
          if (errs.length > 0) {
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
            sectionCss: params.sectionCss || "",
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
          thinkingLevel: "low",
          tools: [saveSectionTool],
        },
        getApiKey: () => apiKey,
        sessionId: `rewrite-${talkId}-${sec.id}-a${attempt}`,
      });

      try {
        await secAgent.prompt(
          `TALK THEME & PALETTE:\n${JSON.stringify(
            {
              kicker: plan.kicker,
              title: plan.title,
              colorCues: plan.colorCues,
              palette: plan.palette,
            },
            null,
            2
          )}\n\nVALID SENTENCE ID RANGE: 1..${
            sentences.length
          }\n\nSECTION TO BUILD (scope custom CSS strictly under .sec-${sec.id}):\n${JSON.stringify(
            sec,
            null,
            2
          )}\n\nTRANSCRIPT EXCERPTS:\n${fmtLines(excerpt)}\n\nCall save_section_blocks now.`
        );
        await secAgent.waitForIdle();
        if (saved) return;
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: {
            stage: `section:${sec.id}`,
            attempt,
            error: secAgent.state.errorMessage || "Section agent did not save valid blocks",
          },
        });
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
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  // Run sections with bounded concurrency (2) so upstream gateway never drops sockets
  let doneCount = Object.keys(ckpt.completedSections).length;
  for (let i = 0; i < totalSections; i += 2) {
    const idxs = [i, i + 1].filter((x) => x < totalSections);
    callbacks.onProgress?.(
      `Generating visual sections (${doneCount + 1}/${totalSections})...`,
      Math.round(20 + (doneCount / totalSections) * 70)
    );
    await Promise.all(
      idxs.map(async (idx) => {
        await buildOneSection(idx);
        doneCount = Object.keys(ckpt.completedSections).length;
        callbacks.onProgress?.(
          `Generated section ${doneCount}/${totalSections}`,
          Math.round(20 + (doneCount / totalSections) * 70)
        );
      })
    );
  }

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
      kicker: plan.kicker,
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
