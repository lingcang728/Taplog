import { useCallback, useEffect, useRef, useState } from "react";
import { compile } from "./compiler";
import { Tree, type Fire, type VNode } from "./primitives";
import { sandboxDocument } from "./runtime-source";

interface Props {
  blockId: string;
  source: string;
  /** The source is still streaming in: transient compile/runtime errors are expected until it closes. */
  drafting?: boolean;
  /** Called once after each source version has produced its first UI tree, so spots can be recollected. */
  onRendered?: (blockId: string) => void;
}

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
  const [error, setError] = useState<string | null>(null);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const readyRef = useRef(false);
  const latestCodeRef = useRef<string | null>(null);
  const sentCodeRef = useRef<string | null>(null);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const onRenderedRef = useRef(onRendered);
  onRenderedRef.current = onRendered;
  const notifiedSourceRef = useRef<string | null>(null);

  const pushProgram = useCallback(() => {
    if (!readyRef.current) return;
    const frame = iframeRef.current;
    const code = latestCodeRef.current;
    if (!frame?.contentWindow || !code) return;
    if (sentCodeRef.current === code) return;
    sentCodeRef.current = code;
    frame.contentWindow.postMessage({ type: "program", code }, "*");
  }, []);

  const compileAndPush = useCallback(() => {
    let code: string | null;
    try {
      code = compile(sourceRef.current).code;
    } catch (err: any) {
      setError(String((err && err.message) || err));
      return;
    }
    latestCodeRef.current = code;
    if (!code) {
      setTree(null);
      return;
    }
    pushProgram();
  }, [pushProgram]);

  useEffect(() => {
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
    notifiedSourceRef.current = null;

    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.contentWindow) return;
      const msg = e.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ready") {
        readyRef.current = true;
        pushProgram();
      } else if (msg.type === "tree") {
        setTree(msg.tree as VNode);
        setError(null);
        if (notifiedSourceRef.current !== sourceRef.current) {
          notifiedSourceRef.current = sourceRef.current;
          onRenderedRef.current?.(blockId);
        }
      } else if (msg.type === "runtime-error") {
        setError(String(msg.message || "runtime error"));
      }
    };

    window.addEventListener("message", onMessage);
    document.body.appendChild(frame);

    latestCodeRef.current = null;
    compileAndPush();

    return () => {
      window.removeEventListener("message", onMessage);
      frame.remove();
      if (iframeRef.current === frame) iframeRef.current = null;
      readyRef.current = false;
    };
  }, [blockId, compileAndPush, pushProgram]);

  useEffect(() => {
    compileAndPush();
  }, [source, compileAndPush]);

  const fire = useCallback<Fire>((vid, event, args) => {
    iframeRef.current?.contentWindow?.postMessage({ type: "event", vid, event, args }, "*");
  }, []);

  return (
    <div className="iu-root">
      {error && !drafting ? (
        <p className="iu-error" role="status">
          界面脚本提示：{error}
        </p>
      ) : null}
      {tree ? <Tree v={tree} fire={fire} /> : null}
    </div>
  );
}
