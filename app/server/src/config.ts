import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Model } from "@mariozechner/pi-ai";
import type { AsrProvider, AuthMode } from "./types.js";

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
const getBool = (key: string, fallback = false): boolean => {
  const v = getEnv(key);
  if (!v) return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
};

export const SAMPLES_DIR = path.resolve(
  APP_DIR,
  getEnv("SAMPLES_DIR", "samples")
);
export const WEB_DIST_DIR = path.resolve(
  APP_DIR,
  getEnv("WEB_DIST_DIR", path.join("web", "dist"))
);

export type DeepSeekProvider = "opencode" | "official";

const normalizeProvider = (v: string): DeepSeekProvider =>
  v.trim().toLowerCase() === "official" ? "official" : "opencode";

export const PROVIDER_ENDPOINTS: Record<
  AsrProvider,
  { baseUrl: string; nativeBaseUrl: string; asrWsUrl: string }
> = {
  // 千问 AI 平台 (Qianwen AI Platform)
  qianwen: {
    baseUrl: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    nativeBaseUrl: "https://maas.qianwenaiapi.com/api/v1",
    asrWsUrl: "wss://maas.qianwenaiapi.com/api-ws/v1/inference",
  },
  // 阿里云 (Aliyun DashScope)
  aliyun: {
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    nativeBaseUrl: "https://dashscope.aliyuncs.com/api/v1",
    asrWsUrl: "wss://dashscope.aliyuncs.com/api-ws/v1/inference",
  },
};

export const DEEPSEEK_ENDPOINTS: Record<
  DeepSeekProvider,
  { baseUrl: string; defaultModel: string }
> = {
  official: {
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-flash",
  },
  opencode: {
    baseUrl: "https://opencode.ai/zen/go/v1",
    defaultModel: "deepseek-v4.1-flash",
  },
};

export const DEFAULT_FALLBACK_MODEL = "qwen3.8-flash";

export const CONFIG = {
  host: getEnv("HOST", "127.0.0.1"),
  port: Number(getEnv("PORT", "8787")),
  qianwenApiKey: getEnv("QIANWEN_API_KEY") || getEnv("DASHSCOPE_API_KEY"),
  qianwenBaseUrl: getEnv(
    "QIANWEN_BASE_URL",
    PROVIDER_ENDPOINTS.qianwen.baseUrl
  ).replace(/\/$/, ""),
  qianwenNativeBaseUrl: getEnv(
    "QIANWEN_NATIVE_BASE_URL",
    PROVIDER_ENDPOINTS.qianwen.nativeBaseUrl
  ).replace(/\/$/, ""),
  qianwenAsrWsUrl: getEnv(
    "QIANWEN_ASR_WS_URL",
    PROVIDER_ENDPOINTS.qianwen.asrWsUrl
  ),
  deepseekProvider: normalizeProvider(getEnv("DEEPSEEK_PROVIDER") || "opencode"),
  deepseekApiKey: getEnv("DEEPSEEK_API_KEY"),
  deepseekBaseUrl: (
    getEnv("DEEPSEEK_BASE_URL") || DEEPSEEK_ENDPOINTS.opencode.baseUrl
  ).replace(/\/$/, ""),
  deepseekOfficialApiKey: getEnv("DEEPSEEK_OFFICIAL_API_KEY"),
  deepseekOfficialBaseUrl: (
    getEnv("DEEPSEEK_OFFICIAL_BASE_URL") || DEEPSEEK_ENDPOINTS.official.baseUrl
  ).replace(/\/$/, ""),
  deepseekOfficialModel:
    getEnv("DEEPSEEK_OFFICIAL_MODEL") || DEEPSEEK_ENDPOINTS.official.defaultModel,
  models: {
    asrStreaming: getEnv("MODEL_ASR_STREAMING", "qwen-audio-3.1-asr-flash-streaming"),
    asrFiletrans: getEnv("MODEL_ASR_FILETRANS", "qwen-audio-3.1-asr-flash-filetrans"),
    qa: getEnv("MODEL_QA", "deepseek-v4.1-flash"),
    liveBlock: getEnv("MODEL_LIVE_BLOCK", "deepseek-v4.1-flash"),
    rewriteFinal: getEnv("MODEL_REWRITE_A", "deepseek-v4.1-flash"),
    fallbackLlm: getEnv("MODEL_QWEN_FALLBACK", DEFAULT_FALLBACK_MODEL),
  },
  cloudMode: getBool("CLOUD_MODE", false),
  publicOrigins: getEnv("PUBLIC_ORIGIN")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean),
  trustProxy: getBool("TRUST_PROXY", false),
  demoPassword: getEnv("DEMO_ACCESS_PASSWORD"),
  turnstileSiteKey: getEnv("TURNSTILE_SITE_KEY"),
  turnstileSecretKey: getEnv("TURNSTILE_SECRET_KEY"),
  sessionSecret: getEnv("SESSION_SECRET"),
  maxUploadMb: Math.max(1, Number(getEnv("MAX_UPLOAD_MB", "150")) || 150),
  maxConcurrentJobs: Math.max(1, Number(getEnv("MAX_CONCURRENT_JOBS", "3")) || 3),
  workspaceTtlHours: Math.max(1, Number(getEnv("WORKSPACE_TTL_HOURS", "168")) || 168),
};

export const activeDeepSeekKey = (): string =>
  CONFIG.deepseekProvider === "official"
    ? CONFIG.deepseekOfficialApiKey
    : CONFIG.deepseekApiKey;

export interface RuntimeCredentials {
  mode: AuthMode;
  asrProvider: AsrProvider;
  asrApiKey: string;
  qianwenBaseUrl: string;
  qianwenNativeBaseUrl: string;
  qianwenAsrWsUrl: string;
  deepseekProvider: DeepSeekProvider;
  deepseekApiKey: string;
  deepseekBaseUrl: string;
  deepseekModel: string;
  fallbackModel: string;
}

export interface RequestContext {
  /** Null in local mode (flat DATA_DIR); non-empty visitor id in cloud mode. */
  workspaceId: string | null;
  creds: RuntimeCredentials;
}

export class ApiKeyRequiredError extends Error {
  readonly status = 401;
  readonly code = "KEY_REQUIRED";
  constructor(message = "API key required. Configure your own key or unlock with password.") {
    super(message);
    this.name = "ApiKeyRequiredError";
  }
}

export function serverCredentials(mode: "local" | "demo" = "local"): RuntimeCredentials {
  const dsProvider = CONFIG.deepseekProvider;
  const dsKey = activeDeepSeekKey();
  return {
    mode,
    asrProvider: CONFIG.qianwenNativeBaseUrl.includes("dashscope.aliyuncs.com")
      ? "aliyun"
      : "qianwen",
    asrApiKey: CONFIG.qianwenApiKey,
    qianwenBaseUrl: CONFIG.qianwenBaseUrl,
    qianwenNativeBaseUrl: CONFIG.qianwenNativeBaseUrl,
    qianwenAsrWsUrl: CONFIG.qianwenAsrWsUrl,
    deepseekProvider: dsProvider,
    deepseekApiKey: dsKey,
    deepseekBaseUrl:
      dsProvider === "official"
        ? CONFIG.deepseekOfficialBaseUrl
        : CONFIG.deepseekBaseUrl,
    deepseekModel:
      dsProvider === "official"
        ? CONFIG.deepseekOfficialModel
        : CONFIG.models.qa,
    fallbackModel: CONFIG.models.fallbackLlm,
  };
}

export function emptyCredentials(): RuntimeCredentials {
  return {
    mode: "none",
    asrProvider: "qianwen",
    asrApiKey: "",
    qianwenBaseUrl: PROVIDER_ENDPOINTS.qianwen.baseUrl,
    qianwenNativeBaseUrl: PROVIDER_ENDPOINTS.qianwen.nativeBaseUrl,
    qianwenAsrWsUrl: PROVIDER_ENDPOINTS.qianwen.asrWsUrl,
    deepseekProvider: "official",
    deepseekApiKey: "",
    deepseekBaseUrl: DEEPSEEK_ENDPOINTS.official.baseUrl,
    deepseekModel: DEEPSEEK_ENDPOINTS.official.defaultModel,
    fallbackModel: CONFIG.models.fallbackLlm,
  };
}

export function customCredentials(input: {
  asrProvider: AsrProvider;
  asrApiKey: string;
  deepseekApiKey?: string;
  deepseekProvider?: DeepSeekProvider;
}): RuntimeCredentials {
  const endpoints = PROVIDER_ENDPOINTS[input.asrProvider] ?? PROVIDER_ENDPOINTS.qianwen;
  const dsProvider: DeepSeekProvider = input.deepseekProvider === "opencode" ? "opencode" : "official";
  const dsEndpoints = DEEPSEEK_ENDPOINTS[dsProvider];
  return {
    mode: "custom",
    asrProvider: input.asrProvider,
    asrApiKey: input.asrApiKey.trim(),
    qianwenBaseUrl: endpoints.baseUrl,
    qianwenNativeBaseUrl: endpoints.nativeBaseUrl,
    qianwenAsrWsUrl: endpoints.asrWsUrl,
    deepseekProvider: dsProvider,
    deepseekApiKey: (input.deepseekApiKey ?? "").trim(),
    deepseekBaseUrl: dsEndpoints.baseUrl,
    deepseekModel: dsEndpoints.defaultModel,
    fallbackModel: CONFIG.models.fallbackLlm,
  };
}

const requestStore = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return requestStore.run(ctx, fn);
}

export function getRequestContext(): RequestContext {
  const existing = requestStore.getStore();
  if (existing) return existing;
  return {
    workspaceId: null,
    creds: serverCredentials("local"),
  };
}

export function hasAiCredentials(creds: RuntimeCredentials = getRequestContext().creds): boolean {
  if (creds.mode === "none") return false;
  return Boolean(creds.asrApiKey || creds.deepseekApiKey);
}

export function isUsingFallbackModel(creds: RuntimeCredentials = getRequestContext().creds): boolean {
  return Boolean(creds.asrApiKey) && !creds.deepseekApiKey;
}

export function activeLlmModelId(
  requestedModelId: string = CONFIG.models.qa,
  creds: RuntimeCredentials = getRequestContext().creds
): { modelId: string; usingFallback: boolean } {
  const actualId = requestedModelId.startsWith("deepseek:")
    ? requestedModelId.slice("deepseek:".length)
    : requestedModelId;
  const wantsDeepSeek =
    requestedModelId.startsWith("deepseek") || requestedModelId.startsWith("deepseek:");
  if (wantsDeepSeek) {
    if (creds.deepseekApiKey) {
      if (creds.deepseekProvider === "official") {
        const officialId =
          actualId === "deepseek-v4.1-flash" || actualId === "deepseek-flash"
            ? creds.deepseekModel || DEEPSEEK_ENDPOINTS.official.defaultModel
            : actualId;
        return { modelId: officialId, usingFallback: false };
      }
      return { modelId: actualId, usingFallback: false };
    }
    return { modelId: creds.fallbackModel || DEFAULT_FALLBACK_MODEL, usingFallback: true };
  }
  return { modelId: actualId, usingFallback: false };
}

export function getActiveAsrConfig(): {
  provider: AsrProvider;
  apiKey: string;
  nativeBaseUrl: string;
  wsUrl: string;
  streamingModel: string;
  filetransModel: string;
} {
  const { creds } = getRequestContext();
  return {
    provider: creds.asrProvider,
    apiKey: creds.asrApiKey,
    nativeBaseUrl: creds.qianwenNativeBaseUrl,
    wsUrl: creds.qianwenAsrWsUrl,
    streamingModel: CONFIG.models.asrStreaming,
    filetransModel: CONFIG.models.asrFiletrans,
  };
}

/**
 * Routes DeepSeek requests to the active DeepSeek provider (OpenCode Go or DeepSeek Official API)
 * when a DeepSeek key is configured. If no DeepSeek key is configured, automatically falls back
 * to Qwen 3.8 Flash (`qwen3.8-flash`) on the configured Qianwen / Aliyun platform.
 */
export function createPiModel(modelId: string, session: string = randomUUID()): {
  model: Model<"openai-completions">;
  apiKey: string;
  isMiniMax: boolean;
  usingFallback: boolean;
} {
  const { creds } = getRequestContext();
  if (creds.mode === "none") throw new ApiKeyRequiredError();

  const wantsDeepSeek =
    modelId.startsWith("deepseek") || modelId.startsWith("deepseek:");
  const { modelId: resolvedId, usingFallback } = activeLlmModelId(modelId, creds);

  if (wantsDeepSeek && !usingFallback) {
    if (creds.deepseekProvider === "official") {
      return {
        apiKey: creds.deepseekApiKey,
        isMiniMax: false,
        usingFallback: false,
        model: {
          id: resolvedId,
          name: resolvedId,
          api: "openai-completions",
          provider: "deepseek",
          baseUrl: creds.deepseekBaseUrl,
          headers: { "user-agent": "traceable-visual-notes/0.2" },
          reasoning: true,
          thinkingLevelMap: { minimal: "low", low: "low", medium: "low", high: "high", xhigh: "max" },
          input: ["text", "image"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 1000000,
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
        } as Model<"openai-completions">,
      };
    }

    return {
      apiKey: creds.deepseekApiKey,
      isMiniMax: false,
      usingFallback: false,
      model: {
        id: resolvedId,
        name: resolvedId,
        api: "openai-completions",
        provider: "deepseek",
        baseUrl: creds.deepseekBaseUrl,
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

  if (!creds.asrApiKey) {
    throw new ApiKeyRequiredError("Missing Qianwen / Aliyun API key");
  }

  const isMiniMax = resolvedId.toLowerCase().includes("minimax");
  const isMultimodalQwen = /^qwen3\.8|^qwen-vl|^qwen2\.5-vl|^qwen3-vl/i.test(resolvedId);
  return {
    apiKey: creds.asrApiKey,
    isMiniMax,
    usingFallback,
    model: {
      id: resolvedId,
      name: resolvedId,
      api: "openai-completions",
      provider: creds.asrProvider,
      baseUrl: creds.qianwenBaseUrl,
      reasoning: true,
      input: isMultimodalQwen ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: isMultimodalQwen ? 262144 : 1000000,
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
