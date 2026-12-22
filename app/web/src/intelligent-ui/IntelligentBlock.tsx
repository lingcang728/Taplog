import { useCallback, useEffect, useRef, useState } from "react";
import { compile } from "./compiler";
import { Drafting, Tree, type Fire, type VNode } from "./primitives";
import { sandboxDocument } from "./runtime-source";

interface Props {
  blockId: string;
  source: string;
  /** The source is still streaming in: transient compile/runtime errors are expected until it closes. */
  drafting?: boolean;
  /** Called when a finished source is on the page, so spots can be recollected. */
  onRendered?: (blockId: string) => void;
}

/** Whether anything in the block reacts to the reader. */
const operable = (v: VNode | null): boolean => !!v && (!!v.e?.length || v.c.some((c) => typeof c !== "string" && operable(c)));

/**
 * Renders one lecture-note block written in the Intelligent UI format.
 *
 * The block's source is compiled in the page, executed inside its own hidden
 * sandboxed iframe (opaque origin, CSP default-src 'none'), and the resulting
 * serializable tree is drawn with React. Only the host's primitives exist;
 * model code never touches the page DOM.
 */
export function IntelligentBlock({ blockId, source, drafting, onRendered }: Props) {
  const [tree, setTree] = useState<VNode | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const latestCodeRef = useRef<string | null>(null);
  const sentCodeRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  const draftingRef = useRef(drafting);
  draftingRef.current = drafting;
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;
  const notifiedSourceRef = useRef<string | null>(null);

  /** The sandbox. Made when there is something to run, and taken away once a finished block needs no more. */
  const open = useCallback(() => {
    if (iframeRef.current) return;
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.style.cssText =
      "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;border:0;";
    frame.srcdoc = sandboxDocument();
    iframeRef.current = frame;
    readyRef.current = false;
    sentCodeRef.current = null;
    busyRef.current = false;
    document.body.appendChild(frame);
  }, []);
  const close = useCallback(() => {
    iframeRef.current?.remove();
    iframeRef.current = null;
    readyRef.current = false;
    busyRef.current = false;
  }, []);

  const pushProgram = useCallback(() => {
    const code = latestCodeRef.current;
    if (!code) return;
    // One program at a time. While one runs, newer ones replace each other and only the last is sent.
    if (sentCodeRef.current === code || busyRef.current) return;
    open();
    const frame = iframeRef.current;
    if (!readyRef.current || !frame?.contentWindow) return;
    sentCodeRef.current = code;
    busyRef.current = true;
    frame.contentWindow.postMessage({ type: "program", code }, "*");
  }, [open]);

  /** The finished block is on the page: its parts can be tied to the talk now. */
  const landed = useCallback(() => {
    if (draftingRef.current || busyRef.current || notifiedSourceRef.current === sourceRef.current) return;
    notifiedSourceRef.current = sourceRef.current;
    onRenderedRef.current?.(blockId);
  }, [blockId]);

  const compileAndPush = useCallback(() => {
    let code: string | null;
    try {
      code = compile(sourceRef.current).code;
    } catch (err: any) {
      // Half written: the last good picture stays until the next words complete it.
      if (!draftingRef.current) console.warn("Note block", blockId, err?.message || err);
      return;
    }
    latestCodeRef.current = code;
    if (code) pushProgram();
    else if (!draftingRef.current) setTree(null);
  }, [blockId, pushProgram]);

  useEffect(() => {
    const next = () => {
      busyRef.current = false;
      pushProgram();
    };

    const onMessage = (e: MessageEvent) => {
      const frame = iframeRef.current;
      if (!frame || e.source !== frame.contentWindow) return;
      const msg = e.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ready") {
        readyRef.current = true;
        pushProgram();
      } else if (msg.type === "tree") {
        setTree(msg.tree as VNode);
        next();
        landed();
        // Most blocks are still pictures. A sandbox is only kept for those that can be operated.
        if (!draftingRef.current && !busyRef.current && !operable(msg.tree)) close();
      } else if (msg.type === "runtime-error") {
        if (!draftingRef.current) console.warn("Note block", blockId, msg.message);
        next();
      }
    };

    window.addEventListener("message", onMessage);
    notifiedSourceRef.current = null;
    latestCodeRef.current = null;
    sentCodeRef.current = null;
    compileAndPush();

    return () => {
      window.removeEventListener("message", onMessage);
      close();
    };
  }, [blockId, compileAndPush, pushProgram, landed, close]);

  useEffect(() => {
    compileAndPush();
    // The last words may have been drawn already when the block is saved.
    if (!drafting && sentCodeRef.current === latestCodeRef.current && !busyRef.current) landed();
  }, [source, drafting, compileAndPush, landed]);

  const fire = useCallback<Fire>((vid, event, args) => {
    iframeRef.current?.contentWindow?.postMessage({ type: "event", vid, event, args }, "*");
  }, []);

  return (
    <div className="iu-root">
      <Drafting.Provider value={!!drafting}>{tree ? <Tree v={tree} fire={fire} /> : null}</Drafting.Provider>
    </div>
  );
}
