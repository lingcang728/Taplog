import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentTool } from "@mariozechner/pi-agent-core";
import { Type } from "@sinclair/typebox";
import { CONFIG, createPiModel, loadPrompt } from "../config.js";
import { appendLog, keepPrevious, readMeta, readNote, resolveNoteTimestamps, talkDir, updateMeta, writeNote } from "../store.js";
import { plainText, type NoteBlock, type NoteDocument, type NoteSection, type NoteSource, type TalkPalette, type TranscriptSentence } from "../types.js";
import { mergeSources, modelWriter, type NoteKeeper, noteSystemPrompt, peopleNow, runBlocks, type TextModel, timed } from "./note-run.js";
import { choicesPrompt } from "../settings.js";
import { fmtLines, maxNo, type WriterEvents } from "./note-writer.js";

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
      description: "2-5 short topic tags in the language of the note (1-3 words each), for finding the talk later",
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

interface Plan {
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
}

/** What is finished so far, so that a retry goes on where the last attempt stopped. */
interface Checkpoint {
  format: 2;
  model: string;
  plan?: Plan;
  blocks: NoteBlock[];
  /** Sections that are completely written. */
  done: string[];
}

export interface FinalEvents extends WriterEvents {
  /** The note changed without a block being finished: the plan is known, or old blocks made room. */
  note: (note: NoteDocument) => void;
  step: (done: number, total: number) => void;
  /** The plan was asked for, or its first words are here. Null when it is done. */
  planning: (state: "asked" | "writing" | null) => void;
}

const checkpointPath = (talkId: string) => path.join(talkDir(talkId), "rewrite-checkpoint.json");
export const dropCheckpoint = (talkId: string) => fs.rmSync(checkpointPath(talkId), { force: true });

function readCheckpoint(talkId: string): Checkpoint | null {
  try {
    const c = JSON.parse(fs.readFileSync(checkpointPath(talkId), "utf8")) as Checkpoint;
    return c.format === 2 ? c : null;
  } catch {
    return null;
  }
}

/** The note the final pass starts from: the finished one when it is written again, else the live one. */
export const baseNote = (talkId: string) => readNote(talkId, "final") ?? readNote(talkId, "live");

/** The unfinished final note of a talk, for a page that opens in the middle. */
export function draftNote(talkId: string, sentences: TranscriptSentence[]): NoteDocument | null {
  const c = readCheckpoint(talkId);
  return c?.plan ? compose(c, baseNote(talkId), sentences) : null;
}

const mainEnd = (list: NoteSource[]) => Math.max(0, ...list.filter((s) => s.kind === "main").map((s) => s.sentences[1]));

/**
 * The page while the final note is written: the new blocks from the top, then the old blocks for the
 * part of the talk the pen has not reached. So nothing the reader has disappears before its better
 * version is there.
 */
export function compose(c: Pick<Checkpoint, "model" | "plan" | "blocks">, base: NoteDocument | null, sentences: TranscriptSentence[], writing?: { section: string; sources: NoteSource[] }): NoteDocument {
  const plan = c.plan!;
  const reached = Math.max(mainEnd(writing?.sources ?? []), ...c.blocks.map((b) => mainEnd(b.sources)), 0);
  const old = (base?.blocks ?? []).filter((b) => {
    const main = b.sources.find((s) => s.kind === "main") ?? b.sources[0];
    return main && (main.sentences[0] + main.sentences[1]) / 2 > reached;
  });
  // The section being started comes along without a block, so that its first one is drawn in the right place.
  const used = (list: { id: string }[], blocks: NoteBlock[]) => list.filter((s) => s.id === writing?.section || blocks.some((b) => b.section === s.id));
  return resolveNoteTimestamps(
    {
      version: "draft",
      model: c.model,
      generatedAt: new Date().toISOString(),
      title: plan.title,
      lead: plan.lead,
      colorCues: plan.colorCues,
      palette: plan.palette,
      sections: [...(used(plan.sections, c.blocks) as NoteSection[]).map(({ id, title }) => ({ id, title })), ...(used(base?.sections ?? [], old) as NoteSection[])],
      blocks: [...c.blocks, ...old.map((b) => ({ ...b, old: true }))],
    },
    sentences
  );
}

/**
 * The final note, written once the whole talk is known. A recording, an import and "write again" all
 * end here. First a plan, then one section after the other through the same runBlocks as the live note.
 */
export async function runFullRewriteAgent(
  talkId: string,
  sentences: TranscriptSentence[],
  overrideModel: string | undefined,
  events: FinalEvents,
  model?: TextModel,
  signal?: AbortSignal
): Promise<NoteDocument> {
  const t0 = Date.now();
  const modelId = overrideModel || CONFIG.models.rewriteFinal;
  const base = baseNote(talkId);
  const validIds = new Set(sentences.map((s) => s.id));

  const loaded = readCheckpoint(talkId);
  const ckpt: Checkpoint = loaded?.model === modelId ? loaded : { format: 2, model: modelId, blocks: [], done: [] };
  const saveCkpt = () => fs.writeFileSync(checkpointPath(talkId), JSON.stringify(ckpt, null, 2), "utf8");

  updateMeta(talkId, { status: "generating", errorMessage: undefined });

  // Stage 1: Pi Agent plans the full talk (reused from checkpoint if already completed; retries up to 3x)
  if (!ckpt.plan) {
    const { model: planModel, apiKey } = createPiModel(modelId);
    const planRules = `${loadPrompt("visual-note-rules.md")}\n\n---\n\n${loadPrompt("rewrite-plan.md")}\n\nCall the tool \`save_talk_plan\` with your complete blueprint.\n\n---\n\n${choicesPrompt(sentences.map((s) => s.text))}`;
    const live = readNote(talkId, "live");
    const liveRef =
      live && live.blocks.length > 0
        ? `\n\nLIVE-RECORDING NOTES FOR REFERENCE (reorganize freely):\n${live.blocks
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
          // Numbers go on from the note that is being replaced, so an old and a new block on the page at
          // the same time never share an id, and links to old blocks never point at a different new one.
          let blockNo = maxNo(base?.blocks ?? []);
          let sectionNo = maxNo(base?.sections ?? []);
          ckpt.plan = {
            title: params.title,
            tags: params.tags?.map((t) => t.trim()).filter(Boolean).slice(0, 5),
            lead: params.lead,
            colorCues: params.colorCues,
            palette: params.palette,
            sections: params.sections.map((s) => ({
              id: `s${++sectionNo}`,
              title: s.title,
              blockOutline: s.blockOutline.map((b) => ({ ...b, id: `b${++blockNo}`, sources: b.sources as NoteSource[] })),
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
          systemPrompt: planRules,
          model: planModel,
          // Planning must not spend tens of seconds in invisible reasoning before the first section
          // can appear; the plan is a small blueprint and streams in fast with thinking off.
          thinkingLevel: "off",
          tools: [savePlanTool],
        },
        getApiKey: () => apiKey,
        sessionId: `rewrite-plan-${talkId}-a${attempt}`,
      });

      let answered = false;
      planAgent.subscribe((ev) => {
        if (ev.type === "message_update" && !answered) (answered = true), events.planning("writing");
      });
      const stop = () => planAgent.abort();
      signal?.addEventListener("abort", stop);
      try {
        signal?.throwIfAborted();
        events.planning("asked");
        await planAgent.prompt(
          `Full numbered transcript (${sentences.length} sentences, valid IDs 1..${sentences.length}):\n${fmtLines(
            sentences
          )}${liveRef}\n\nCall save_talk_plan.`
        );
        await planAgent.waitForIdle();
        signal?.throwIfAborted();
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
        if (signal?.aborted) throw err;
        appendLog(talkId, {
          kind: "rewrite",
          model: modelId,
          detail: { stage: "plan", attempt, error: err?.message || String(err) },
        });
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    }
    events.planning(null);
  }

  // Stage 2: one section after the other, in reading order, each block shown while it is written.
  const plan = ckpt.plan!;
  // Give the talk its real name and tags as soon as the plan is known, not after every section.
  updateMeta(talkId, {
    ...(readMeta(talkId)?.titleByUser ? {} : { title: plan.title }),
    ...(plan.tags?.length ? { tags: plan.tags } : {}),
  });
  const total = plan.sections.length;
  const write = model ?? modelWriter(modelId, `rewrite-${talkId}`, signal);
  const system = noteSystemPrompt("final-notes.md", sentences);
  events.note(compose(ckpt, base, sentences));
  events.step(ckpt.done.length, total);

  for (const sec of plan.sections) {
    if (ckpt.done.includes(sec.id)) continue;
    for (let attempt = 1; ; attempt++) {
      const left = sec.blockOutline.filter((b) => !ckpt.blocks.some((x) => x.id === b.id));
      if (!left.length) break;
      const needed = new Set<number>();
      for (const b of left) for (const { sentences: [a, z] } of b.sources) for (let k = a - 6; k <= z + 6; k++) needed.add(k);
      const excerpt = sentences.filter((s) => needed.has(s.id));
      const queue = [...left];
      const keeper: NoteKeeper = {
        section: () => {},
        begin: (d) => {
          const plan = d.op === "block" ? queue.shift() : undefined;
          if (!plan || d.op !== "block") return null;
          const byId = new Map(sentences.map((s) => [s.id, s]));
          const sources = d.sources.length ? d.sources : timed(mergeSources(plan.sources), byId);
          events.note(compose(ckpt, base, sentences, { section: sec.id, sources }));
          return { block: { id: plan.id, section: sec.id, title: d.title, topic: d.topic, sources, plain: [], rev: 1 }, sectionTitle: sec.title };
        },
        save: (block) => {
          ckpt.blocks.push(block);
          saveCkpt();
          events.saved(compose(ckpt, base, sentences), block.id);
        },
      };
      let problem: string;
      events.status("asked");
      try {
        const r = await runBlocks({
          model: write,
          system,
          prompt: [
            `TALK: ${plan.title}\nCOLOURS: ${plan.colorCues}`,
            `ALL SECTIONS:\n${plan.sections.map((s) => `- ${s.title}${s === sec ? " (this one)" : ""}`).join("\n")}`,
            `BLOCKS TO WRITE NOW, in this order (section "${sec.title}"):\n${JSON.stringify(left.map(({ id: _, ...b }) => b), null, 1)}`,
            peopleNow(ckpt.blocks),
            `TRANSCRIPT:\n${fmtLines(excerpt)}`,
            `Write exactly these ${left.length} blocks, one after another.`,
          ].join("\n\n"),
          shown: excerpt,
          fallback: [excerpt[0].id, excerpt.at(-1)!.id],
          answering: () => events.status("writing"),
          keeper,
          events,
        });
        // The model may join two planned blocks into one. That is its call, as long as something is there.
        if (r.saved.length && !r.rejected.length) break;
        problem = r.rejected.join(" | ") || "No block written";
      } catch (err: any) {
        if (signal?.aborted) throw err;
        problem = err?.message || String(err);
      }
      appendLog(talkId, { kind: "rewrite", model: modelId, detail: { stage: `section:${sec.id}`, attempt, error: problem } });
      if (attempt === 3) {
        if (ckpt.blocks.some((b) => b.section === sec.id)) break;
        throw new Error(problem);
      }
      events.status("retry");
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    ckpt.done.push(sec.id);
    saveCkpt();
    events.step(ckpt.done.length, total);
  }

  const sections: NoteSection[] = plan.sections.filter((s) => ckpt.blocks.some((b) => b.section === s.id)).map((s) => ({ id: s.id, title: s.title }));
  const blocks = ckpt.blocks;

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

  signal?.throwIfAborted();
  keepPrevious(talkId);
  writeNote(talkId, finalNote);
  updateMeta(talkId, {
    ...(readMeta(talkId)?.titleByUser ? {} : { title: plan.title }),
    ...(plan.tags?.length ? { tags: plan.tags } : {}),
    progress: undefined,
    status: "ready",
    hasFinalNote: true,
    errorMessage: undefined,
  });
  dropCheckpoint(talkId);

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
  return finalNote;
}
