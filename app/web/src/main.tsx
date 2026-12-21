import "./liquid-glass.css";
import "./styles.css";
import "./intelligent-ui/intelligent-ui.css";
import { createRoot } from "react-dom/client";
import App from "./App";
import { tuneGlass } from "./ui/Glass";

/**
 * The liquid-glass WebGL engine is heavy on software renderers (SwiftShader / llvmpipe) and on some
 * GPU drivers: the first glass draw blocked the main thread for ~5 s here. The engine already falls
 * back to plain CSS when WebGL2 is unavailable, so switch to that fallback for software renderers
 * and let anyone force it with ?lite=1 (or turn it off again with ?lite=0).
 */
function shouldUseLiteGlass(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("lite");
    if (q === "1") {
      localStorage.setItem("taplog.liteGlass", "1");
      return true;
    }
    if (q === "0") {
      localStorage.removeItem("taplog.liteGlass");
      return false;
    }
    if (localStorage.getItem("taplog.liteGlass") === "1") return true;
  } catch {}
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") as WebGL2RenderingContext | null;
    if (!gl) return true;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext
      ? String(gl.getParameter((ext as unknown as { UNMASKED_RENDERER_WEBGL: number }).UNMASKED_RENDERER_WEBGL) ?? "")
      : "";
    const lose = gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)) return true;
  } catch {}
  return false;
}

if (shouldUseLiteGlass()) {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
    if (/^(webgl2?|experimental-webgl)$/i.test(type)) return null;
    return (orig as (...a: unknown[]) => RenderingContext | null).apply(this, [type, ...args]);
  } as typeof HTMLCanvasElement.prototype.getContext;
}

tuneGlass();

createRoot(document.getElementById("root")!).render(<App />);
