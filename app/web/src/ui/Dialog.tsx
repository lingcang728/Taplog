import { animate } from "motion";
import { useEffect, useRef, useState } from "react";
import { spring } from "../lib/motion";
import { Icon } from "./Icon";

export interface DialogSpec {
  icon: string;
  title: string;
  text: string;
  /** The last action is the main one. */
  actions: { label: string; run?: () => void }[];
  calm?: boolean;
  danger?: boolean;
}

let show: (d: DialogSpec | null) => void = () => {};
export const dialog = (d: DialogSpec) => show(d);

export function DialogHost() {
  const [d, setD] = useState<DialogSpec | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  show = setD;
  useEffect(() => {
    const b = box.current;
    if (!d || !b) return;
    b.showModal();
    animate(b, { opacity: [0, 1], scale: [0.94, 1] }, spring("emphasis"));
  }, [d]);
  // Leave first, then act, so the dialog never just vanishes.
  const leave = async (run?: () => void) => {
    const b = box.current;
    if (b) {
      b.classList.add("leaving");
      await animate(b, { opacity: 0, scale: 0.96 }, spring("microInteraction")).finished;
    }
    setD(null);
    run?.();
  };
  if (!d) return null;
  return (
    <dialog ref={box} className="dlg" onCancel={(e) => e.preventDefault()} aria-labelledby="dlg-title">
      <div className={`art ${d.calm ? "calm" : ""}`}>
        <Icon n={d.icon} />
      </div>
      <h2 id="dlg-title">{d.title}</h2>
      <p>{d.text}</p>
      <div className="row">
        {d.actions.map((a, i) => {
          const main = i === d.actions.length - 1;
          return (
            <button
              key={a.label}
              autoFocus={main}
              className={`pill only ${main ? (d.danger ? "rec" : "main") : ""}`}
              onClick={() => leave(a.run)}
            >
              {a.label}
            </button>
          );
        })}
      </div>
    </dialog>
  );
}
