import type { TalkMeta, Work } from "../types";
import { fmt, T } from "./text";

/** What the server is waiting for, with the moment it began on this page's clock. */
export interface Doing extends Work {
  since: number;
}

/** What the agent that writes is doing, or null when it has nothing in hand. */
export function agentText(w: Work): string | null {
  if (w.agent === "retry") return T.agentRetry;
  if (w.agent === "checking") return T.agentChecking;
  if (w.planning) return w.agent === "asked" ? T.planAsked : T.stepPlan;
  return w.agent === "asked" ? T.agentAsked : w.agent === "writing" ? T.agentWriting : null;
}

/** What the work after recording or import is doing now, in words. Null when there is nothing to say. */
export function stepText(p: TalkMeta["progress"], w: Work = {}): string | null {
  if (p?.step === "asr" && p.total) return p.done ? T.stepAsr(fmt(p.done), fmt(p.total)) : w.hear === "listen" ? T.hearAsked : T.hearCut;
  if (p?.step === "plan") return agentText({ ...w, planning: true });
  if (p?.step === "sections" && p.total) {
    const at = Math.min(p.total, (p.done ?? 0) + 1);
    return w.agent === "asked" ? T.sectionAsked(at, p.total) : w.agent === "retry" ? T.agentRetry : w.agent === "checking" ? T.agentChecking : T.stepSections(at, p.total);
  }
  return null;
}

/** One share of the whole wait: hearing is the first fifth, planning a little more, drawing the rest. */
export function stepShare(p: TalkMeta["progress"]): number | null {
  if (p?.step === "asr" && p.total) return 0.2 * ((p.done ?? 0) / p.total);
  if (p?.step === "plan") return 0.25;
  if (p?.step === "sections" && p.total) return 0.3 + 0.7 * ((p.done ?? 0) / p.total);
  return null;
}
