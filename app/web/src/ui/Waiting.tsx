import { motion } from "motion/react";
import { useEffect, useState } from "react";
import { POP, spring } from "../lib/motion";
import { agentText, type Doing, stepText } from "../lib/progress";
import { fmt, T } from "../lib/text";
import type { TalkMeta } from "../types";
import { Icon } from "./Icon";

/** Seconds the current step has taken. Shown only once it takes long enough to wonder. */
export function Elapsed({ since }: { since: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const s = Math.floor((performance.now() - since) / 1000);
  return s >= 4 ? <span className="elapsed">{T.waited(s)}</span> : null;
}

/** An empty note after an import or a recording: the steps to the first words, and which of them is really
 * running. Every line comes from the server; nothing here moves on a timer. */
export function Waiting({ talk, doing, heard }: { talk: TalkMeta; doing: Doing; heard: number }) {
  const hearing = talk.status === "transcribing";
  const p = talk.progress;
  const agent = agentText(doing);
  const steps: { title: string; text: string; state: "done" | "now" | "next" }[] = [
    {
      title: T.stepHear,
      text: hearing ? (p?.done ? T.heardSoFar(fmt(p.done), fmt(p.total ?? 0), heard) : stepText(p, doing) ?? T.hearCut) : heard ? T.heardAll(heard) : "",
      state: hearing ? "now" : "done",
    },
    {
      title: T.stepNote,
      text: agent ?? (heard ? (hearing ? T.needMore : stepText(p, doing) ?? T.stepPlan) : T.needWords),
      state: agent || heard ? "now" : "next",
    },
  ];
  return (
    <motion.ol className="waiting" role="status" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={spring(POP)}>
      {steps.map((s, i) => (
        <li key={i} className={s.state}>
          <span className="mark">{s.state === "now" ? <Icon n="loader-circle" /> : s.state === "done" ? <Icon n="check" /> : null}</span>
          <div>
            <b>{s.title}</b>
            <p>
              {s.text}
              {s.state === "now" && (i === 1 ? doing.agent : doing.hear && !doing.agent) && <Elapsed key={s.text} since={doing.since} />}
            </p>
          </div>
        </li>
      ))}
    </motion.ol>
  );
}
