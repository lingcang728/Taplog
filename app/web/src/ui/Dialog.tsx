import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { animate } from "motion";
import { reduced, spring } from "../lib/motion";
import { Glass } from "./Glass";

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
  const inner = useRef<HTMLDivElement>(null);
  show = setD;
  useEffect(() => {
    const b = box.current;
    if (!d || !b) return;
    // The dialog itself takes the focus. Otherwise the browser focuses the first button and rings it,
    // which makes the quiet choice look like the main one. Enter still picks the main action.
    b.setAttribute("autofocus", "");
    b.showModal();
    b.focus();
    // As on the Mac: the dialog fades in a little larger than it is and settles to its size.
    if (!reduced()) animate(b, { opacity: [0, 1], scale: [1.08, 1] }, spring(["control", { duration: 0.34, bounce: 0.06 }]));
  }, [d]);
  // Leave first, then act, so the dialog never just vanishes.
  const leave = async (run?: () => void) => {
    const b = box.current;
    if (b) {
      b.classList.add("leaving");
      await animate(b, { opacity: 0, scale: 0.96 }, { duration: reduced() ? 0 : 0.16, ease: "easeIn" }).finished;
    }
    setD(null);
    run?.();
  };
  if (!d) return null;
  const main = d.actions.at(-1)!;
  return (
    <dialog
      ref={box}
      className="dlg"
      tabIndex={-1}
      onCancel={(e) => e.preventDefault()}
      onKeyDown={(e) => e.key === "Enter" && e.target === e.currentTarget && (e.preventDefault(), leave(main.run))}
      aria-labelledby="dlg-title"
    >
      <div ref={inner} className="morph-in">
        <div className={`art ${d.calm ? "calm" : ""}`}>
          <Icon n={d.icon} />
        </div>
        <h2 id="dlg-title">{d.title}</h2>
        <p>{d.text}</p>
        <div className="row">
          {d.actions.map((a) => (
            <button key={a.label} className={`pill only ${a === main ? (d.danger ? "rec" : "main") : "quiet"}`} data-glass-host="" onClick={() => leave(a.run)}>
              <Glass />
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </dialog>
  );
}
