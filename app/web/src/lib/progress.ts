import type { TalkMeta } from "../types";
import { fmt, T } from "./text";

/** What the work after recording or import is doing now, in words. Null when there is nothing to say. */
export function stepText(p: TalkMeta["progress"]): string | null {
  if (p?.step === "asr" && p.total) return T.stepAsr(fmt(p.done ?? 0), fmt(p.total));
  if (p?.step === "plan") return T.stepPlan;
  if (p?.step === "sections" && p.total) return T.stepSections(Math.min(p.total, (p.done ?? 0) + 1), p.total);
  return null;
}

/** One share of the whole wait: hearing is the first fifth, planning a little more, drawing the rest. */
export function stepShare(p: TalkMeta["progress"]): number | null {
  if (p?.step === "asr" && p.total) return 0.2 * ((p.done ?? 0) / p.total);
  if (p?.step === "plan") return 0.25;
  if (p?.step === "sections" && p.total) return 0.3 + 0.7 * ((p.done ?? 0) / p.total);
  return null;
}
