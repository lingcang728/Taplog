import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(__dirname, "../..");
export const SPIKES_DIR = path.resolve(__dirname, "..");
export const OUT_DIR = path.join(SPIKES_DIR, "output");

fs.mkdirSync(OUT_DIR, { recursive: true });

export function loadEnv() {
  const envPath = path.join(APP_DIR, ".env");
  const env = { ...process.env };
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
      const s = line.trim();
      if (!s || s.startsWith("#") || !s.includes("=")) continue;
      const i = s.indexOf("=");
      const k = s.slice(0, i).trim();
      const v = s.slice(i + 1).trim();
      if (k && !(k in process.env)) env[k] = v;
    }
  }
  const apiKey = env.QIANWEN_API_KEY || env.DASHSCOPE_API_KEY || "";
  if (!apiKey) {
    throw new Error("Missing QIANWEN_API_KEY in app/.env");
  }
  return {
    apiKey,
    baseUrl: (env.QIANWEN_BASE_URL || "https://maas.qianwenaiapi.com/compatible-mode/v1").replace(/\/$/, ""),
    nativeBaseUrl: (env.QIANWEN_NATIVE_BASE_URL || "https://maas.qianwenaiapi.com/api/v1").replace(/\/$/, ""),
    asrWsUrl: env.QIANWEN_ASR_WS_URL || "wss://maas.qianwenaiapi.com/api-ws/v1/inference",
    deepseekApiKey: env.DEEPSEEK_API_KEY || "",
    deepseekBaseUrl: (env.DEEPSEEK_BASE_URL || "https://api.deepseek.com/v1").replace(/\/$/, ""),
    models: {
      asrStreaming: env.MODEL_ASR_STREAMING || "qwen-audio-3.1-asr-flash-streaming",
      asrFiletrans: env.MODEL_ASR_FILETRANS || "qwen-audio-3.1-asr-flash-filetrans",
      qa: env.MODEL_QA || "qwen3.8-flash",
      liveBlock: env.MODEL_LIVE_BLOCK || "qwen3.7-plus",
      rewriteA: env.MODEL_REWRITE_A || "qwen4-max",
      rewriteB: env.MODEL_REWRITE_B || "qwen3.7-plus",
      rewriteC: env.MODEL_REWRITE_C || "deepseek-v4.1-flash-1017",
      deepseekFlash: env.DEEPSEEK_MODEL_FLASH || "deepseek-flash",
      deepseekPro: env.DEEPSEEK_MODEL_PRO || "deepseek-v4-pro",
    },
  };
}

export async function chatComplete(cfg, {
  model,
  messages,
  temperature = 0.2,
  maxTokens = 4096,
  jsonMode = false,
  enableThinking = false,
  reasoningEffort = null,
  stream = false,
  onDelta = null,
}) {
  const t0 = Date.now();
  const useDirectDeepSeek =
    Boolean(cfg.deepseekApiKey) &&
    (model === "deepseek-flash" ||
      model === "deepseek-v4-pro" ||
      model.startsWith("deepseek:"));
  const actualModel = model.startsWith("deepseek:") ? model.slice("deepseek:".length) : model;
  const endpointBase = useDirectDeepSeek ? cfg.deepseekBaseUrl : cfg.baseUrl;
  const authKey = useDirectDeepSeek ? cfg.deepseekApiKey : cfg.apiKey;

  const body = {
    model: actualModel,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream,
  };
  if (!useDirectDeepSeek) {
    if (reasoningEffort) {
      body.reasoning_effort = reasoningEffort;
    } else if (!actualModel.toLowerCase().includes("minimax")) {
      body.enable_thinking = enableThinking;
    }
  }
  if (jsonMode) {
    body.response_format = { type: "json_object" };
  }
  if (stream) {
    body.stream_options = { include_usage: true };
  }

  let resp;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      resp = await fetch(`${endpointBase}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authKey}`,
          "Content-Type": "application/json",
          Connection: "close",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300000),
      });
      break;
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }

  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`HTTP ${resp.status} (${model}): ${errText.slice(0, 500)}`);
  }

  if (!stream) {
    const data = await resp.json();
    const content = data.choices?.[0]?.message?.content || "";
    return {
      content,
      usage: data.usage || null,
      totalMs: Date.now() - t0,
      ttftMs: Date.now() - t0,
    };
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let content = "";
  let ttftMs = null;
  let usage = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      try {
        const obj = JSON.parse(payload);
        if (obj.usage) usage = obj.usage;
        const delta = obj.choices?.[0]?.delta?.content;
        if (delta) {
          if (ttftMs === null) ttftMs = Date.now() - t0;
          content += delta;
          if (onDelta) onDelta(delta);
        }
      } catch {}
    }
  }

  return {
    content,
    usage,
    ttftMs: ttftMs ?? Date.now() - t0,
    totalMs: Date.now() - t0,
  };
}
