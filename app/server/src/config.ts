import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Model } from "@mariozechner/pi-ai";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_DIR = path.resolve(__dirname, "..");
export const APP_DIR = path.resolve(SERVER_DIR, "..");
export const PROMPTS_DIR = path.join(APP_DIR, "prompts");
export const DATA_DIR = path.join(APP_DIR, "data");

fs.mkdirSync(DATA_DIR, { recursive: true });

function parseDotEnv(filePath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!fs.existsSync(filePath)) return out;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const s = line.trim();
    if (!s || s.startsWith("#") || !s.includes("=")) continue;
    const i = s.indexOf("=");
    const k = s.slice(0, i).trim();
    const v = s.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

const fileEnv = parseDotEnv(path.join(APP_DIR, ".env"));
const getEnv = (key: string, fallback = ""): string =>
  process.env[key] ?? fileEnv[key] ?? fallback;

export const CONFIG = {
  host: getEnv("HOST", "127.0.0.1"),
  port: Number(getEnv("PORT", "8787")),
  qianwenApiKey: getEnv("QIANWEN_API_KEY") || getEnv("DASHSCOPE_API_KEY"),
  qianwenBaseUrl: getEnv(
    "QIANWEN_BASE_URL",
    "https://maas.qianwenaiapi.com/compatible-mode/v1"
  ).replace(/\/$/, ""),
  qianwenNativeBaseUrl: getEnv(
    "QIANWEN_NATIVE_BASE_URL",
    "https://maas.qianwenaiapi.com/api/v1"
  ).replace(/\/$/, ""),
  qianwenAsrWsUrl: getEnv(
    "QIANWEN_ASR_WS_URL",
    "wss://maas.qianwenaiapi.com/api-ws/v1/inference"
  ),
  deepseekApiKey: getEnv("DEEPSEEK_API_KEY"),
  deepseekBaseUrl: getEnv("DEEPSEEK_BASE_URL", "https://opencode.ai/zen/go/v1").replace(
    /\/$/,
    ""
  ),
  models: {
    asrStreaming: getEnv("MODEL_ASR_STREAMING", "qwen-audio-3.1-asr-flash-streaming"),
    asrFiletrans: getEnv("MODEL_ASR_FILETRANS", "qwen-audio-3.1-asr-flash-filetrans"),
    qa: getEnv("MODEL_QA", "deepseek-v4.1-flash"),
    liveBlock: getEnv("MODEL_LIVE_BLOCK", "deepseek-v4.1-flash"),
    rewriteFinal: getEnv("MODEL_REWRITE_A", "deepseek-v4.1-flash"),
  },
};

/**
 * OpenCode Go routes each request by conversation: it wants a stable id per conversation in
 * `x-opencode-session`, and a user agent that names the app. One model object is one conversation.
 */
export function createPiModel(modelId: string, session: string = randomUUID()): {
  model: Model<"openai-completions">;
  apiKey: string;
  isMiniMax: boolean;
} {
  const useDirectDeepSeek =
    Boolean(CONFIG.deepseekApiKey) &&
    (modelId.startsWith("deepseek") || modelId.startsWith("deepseek:"));

  const actualId = modelId.startsWith("deepseek:")
    ? modelId.slice("deepseek:".length)
    : modelId;

  if (useDirectDeepSeek) {
    return {
      apiKey: CONFIG.deepseekApiKey,
      isMiniMax: false,
      model: {
        id: actualId,
        name: actualId,
        api: "openai-completions",
        provider: "deepseek",
        baseUrl: CONFIG.deepseekBaseUrl,
        headers: { "x-opencode-session": session, "user-agent": "traceable-visual-notes/0.2" },
        reasoning: true,
        // DeepSeek V4.1 Flash reads images too (checked 12/15 with a test picture).
        input: ["text", "image"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128000,
        maxTokens: 16384,
        compat: {
          supportsStore: false,
          supportsDeveloperRole: false,
          supportsReasoningEffort: false,
          supportsUsageInStreaming: true,
          maxTokensField: "max_tokens",
          thinkingFormat: "deepseek",
          supportsStrictMode: false,
          requiresReasoningContentOnAssistantMessages: true,
        },
      },
    };
  }

  const isMiniMax = actualId.toLowerCase().includes("minimax");
  return {
    apiKey: CONFIG.qianwenApiKey,
    isMiniMax,
    model: {
      id: actualId,
      name: actualId,
      api: "openai-completions",
      provider: "qianwen",
      baseUrl: CONFIG.qianwenBaseUrl,
      reasoning: true,
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 1000000,
      maxTokens: isMiniMax ? 20000 : 16384,
      compat: {
        supportsStore: false,
        supportsDeveloperRole: false,
        supportsReasoningEffort: isMiniMax,
        supportsUsageInStreaming: true,
        maxTokensField: "max_tokens",
        thinkingFormat: isMiniMax ? "openai" : "qwen",
        supportsStrictMode: false,
      },
    },
  };
}

export function loadPrompt(fileName: string): string {
  const full = path.join(PROMPTS_DIR, fileName);
  return fs.readFileSync(full, "utf8");
}
