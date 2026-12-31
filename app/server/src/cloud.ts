import crypto from "node:crypto";
import type http from "node:http";
import {
  activeLlmModelId,
  CONFIG,
  customCredentials,
  DEEPSEEK_ENDPOINTS,
  emptyCredentials,
  hasAiCredentials,
  isUsingFallbackModel,
  type DeepSeekProvider,
  type RequestContext,
  type RuntimeCredentials,
  serverCredentials,
} from "./config.js";
import type { AsrProvider, AuthStatus } from "./types.js";

const COOKIE_NAME = "an_sid";
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const COOKIE_MAX_AGE_SEC = 7 * 24 * 60 * 60;
const UNLOCK_WINDOW_MS = 15 * 60 * 1000;
const UNLOCK_MAX_FAILURES = 10;

const OWN_HOST =
  /^(127\.0\.0\.1|localhost|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|[a-zA-Z0-9-]+\.local)(:\d+)?$/;

export type TurnstileVerifier = (
  token: string,
  ip: string,
  secret: string
) => Promise<{ ok: boolean; codes?: string[] }>;

export async function defaultVerifyTurnstile(
  token: string,
  ip: string,
  secret: string
): Promise<{ ok: boolean; codes?: string[] }> {
  const form = new URLSearchParams();
  form.set("secret", secret);
  form.set("response", token);
  if (ip) form.set("remoteip", ip);
  const resp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  if (!resp.ok) return { ok: false, codes: [`http-${resp.status}`] };
  const data = (await resp.json().catch(() => null)) as
    | { success?: boolean; "error-codes"?: string[] }
    | null;
  return {
    ok: Boolean(data?.success),
    codes: Array.isArray(data?.["error-codes"]) ? data["error-codes"] : undefined,
  };
}

export function maskSecret(key: string): string {
  const s = key.trim();
  if (!s) return "";
  if (s.length <= 8) return `${s.slice(0, 2)}••••`;
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function sha256(s: string): Buffer {
  return crypto.createHash("sha256").update(s, "utf8").digest();
}

export function safeEqual(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

export function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function signValue(value: string, secret: string): string {
  const sig = crypto.createHmac("sha256", secret).update(value).digest("base64url");
  return `${value}.${sig}`;
}

function verifyValue(signed: string, secret: string): string | null {
  const dot = signed.lastIndexOf(".");
  if (dot <= 0) return null;
  const val = signed.slice(0, dot);
  const sig = signed.slice(dot + 1);
  if (!/^ws_[a-f0-9]{16,32}$/.test(val)) return null;
  const expected = crypto.createHmac("sha256", secret).update(val).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return val;
}

export function sameOriginAllowed(
  req: http.IncomingMessage,
  opts: { cloudMode: boolean; publicOrigins: string[]; trustProxy: boolean }
): boolean {
  const origin = req.headers.origin;
  if (!opts.cloudMode) {
    return (
      OWN_HOST.test(req.headers.host || "") &&
      (!origin || OWN_HOST.test(origin.replace(/^https?:\/\//, "")))
    );
  }
  if (!origin) return true;
  const normOrigin = origin.replace(/\/$/, "");
  if (opts.publicOrigins.some((o) => o === normOrigin)) return true;
  try {
    const originHost = new URL(normOrigin).host.toLowerCase();
    const host = (
      (opts.trustProxy && String(req.headers["x-forwarded-host"] || "").split(",")[0].trim()) ||
      String(req.headers.host || "")
    ).toLowerCase();
    if (host && originHost === host) return true;
    if (OWN_HOST.test(originHost) && OWN_HOST.test(host)) return true;
  } catch {
    return false;
  }
  return false;
}

export interface SessionManagerOptions {
  cloudMode?: boolean;
  demoPassword?: string;
  turnstileSiteKey?: string;
  turnstileSecretKey?: string;
  sessionSecret?: string;
  trustProxy?: boolean;
  publicOrigins?: string[];
  serverCreds?: () => RuntimeCredentials;
  verifyTurnstile?: TurnstileVerifier;
}

interface SessionRecord {
  creds: RuntimeCredentials;
  updatedAt: number;
}

export type UnlockResult =
  | { ok: true; status: AuthStatus }
  | { ok: false; httpStatus: number; code: string; error: string; retryAfterSec?: number };

export class SessionManager {
  readonly cloudMode: boolean;
  private demoPassword: string;
  private turnstileSiteKey: string;
  private turnstileSecretKey: string;
  private secret: string;
  private trustProxy: boolean;
  private publicOrigins: string[];
  private getServerCreds: (mode: "local" | "demo") => RuntimeCredentials;
  private verifyTurnstile: TurnstileVerifier;
  private sessions = new Map<string, SessionRecord>();
  private failures = new Map<string, number[]>();

  constructor(opts: SessionManagerOptions = {}) {
    this.cloudMode = opts.cloudMode ?? CONFIG.cloudMode;
    this.demoPassword = opts.demoPassword ?? CONFIG.demoPassword;
    this.turnstileSiteKey = opts.turnstileSiteKey ?? CONFIG.turnstileSiteKey;
    this.turnstileSecretKey = opts.turnstileSecretKey ?? CONFIG.turnstileSecretKey;
    this.secret = opts.sessionSecret || CONFIG.sessionSecret || crypto.randomBytes(32).toString("hex");
    this.trustProxy = opts.trustProxy ?? CONFIG.trustProxy;
    this.publicOrigins = opts.publicOrigins ?? CONFIG.publicOrigins;
    this.getServerCreds = opts.serverCreds
      ? () => opts.serverCreds!()
      : (mode) => serverCredentials(mode);
    this.verifyTurnstile = opts.verifyTurnstile ?? defaultVerifyTurnstile;
  }

  private getSession(sid: string): SessionRecord | null {
    const rec = this.sessions.get(sid);
    if (!rec) return null;
    if (Date.now() - rec.updatedAt > SESSION_TTL_MS) {
      this.sessions.delete(sid);
      return null;
    }
    rec.updatedAt = Date.now();
    return rec;
  }

  sweepExpired(): void {
    const now = Date.now();
    for (const [sid, rec] of this.sessions) {
      if (now - rec.updatedAt > SESSION_TTL_MS) this.sessions.delete(sid);
    }
    for (const [ip, list] of this.failures) {
      const recent = list.filter((t) => now - t < UNLOCK_WINDOW_MS);
      if (recent.length) this.failures.set(ip, recent);
      else this.failures.delete(ip);
    }
  }

  clientIp(req: http.IncomingMessage): string {
    if (this.trustProxy) {
      const fwd = req.headers["x-forwarded-for"];
      const first = (Array.isArray(fwd) ? fwd[0] : fwd || "").split(",")[0].trim();
      if (first) return first;
    }
    return req.socket?.remoteAddress || "unknown";
  }

  private isHttps(req: http.IncomingMessage): boolean {
    if (this.trustProxy) {
      const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
      if (proto === "https") return true;
    }
    return this.publicOrigins.some((o) => o.startsWith("https://"));
  }

  readSid(req: http.IncomingMessage): string | null {
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies[COOKIE_NAME];
    if (!raw) return null;
    return verifyValue(raw, this.secret);
  }

  /**
   * Resolves the visitor's workspace and runtime credentials for an HTTP request.
   * In cloud mode, issues a signed HttpOnly cookie on first visit.
   */
  resolveHttp(req: http.IncomingMessage, res: http.ServerResponse): { sid: string | null; ctx: RequestContext } {
    if (!this.cloudMode) {
      return {
        sid: null,
        ctx: { workspaceId: null, creds: this.getServerCreds("local") },
      };
    }
    let sid = this.readSid(req);
    if (!sid) {
      sid = `ws_${crypto.randomBytes(12).toString("hex")}`;
      const signed = signValue(sid, this.secret);
      const attrs = [
        `${COOKIE_NAME}=${encodeURIComponent(signed)}`,
        "Path=/",
        "HttpOnly",
        "SameSite=Lax",
        `Max-Age=${COOKIE_MAX_AGE_SEC}`,
      ];
      if (this.isHttps(req)) attrs.push("Secure");
      const prev = res.getHeader("Set-Cookie");
      const next = prev ? [...(Array.isArray(prev) ? prev.map(String) : [String(prev)]), attrs.join("; ")] : attrs.join("; ");
      res.setHeader("Set-Cookie", next);
    }
    const creds = this.credsFor(sid);
    return { sid, ctx: { workspaceId: sid, creds } };
  }

  /** Resolves context for a WebSocket upgrade request. */
  resolveWs(req: http.IncomingMessage): { sid: string | null; ctx: RequestContext } {
    if (!this.cloudMode) {
      return {
        sid: null,
        ctx: { workspaceId: null, creds: this.getServerCreds("local") },
      };
    }
    const sid = this.readSid(req);
    if (!sid) {
      return {
        sid: null,
        ctx: { workspaceId: "ws_anon", creds: emptyCredentials() },
      };
    }
    return { sid, ctx: { workspaceId: sid, creds: this.credsFor(sid) } };
  }

  credsFor(sid: string | null): RuntimeCredentials {
    if (!this.cloudMode) return this.getServerCreds("local");
    if (!sid) return emptyCredentials();
    const rec = this.getSession(sid);
    if (!rec) return emptyCredentials();
    return rec.creds;
  }

  isDemoAvailable(): boolean {
    if (!this.demoPassword) return false;
    const srv = this.getServerCreds("demo");
    return Boolean(srv.asrApiKey);
  }

  getStatus(sid: string | null): AuthStatus {
    const creds = this.credsFor(sid);
    const canUseAi = hasAiCredentials(creds);
    const { modelId, usingFallback } = canUseAi
      ? activeLlmModelId(CONFIG.models.qa, creds)
      : { modelId: creds.fallbackModel, usingFallback: false };
    const fallbackWarning = canUseAi && isUsingFallbackModel(creds);
    const status: AuthStatus = {
      cloudMode: this.cloudMode,
      mode: creds.mode,
      canUseAi,
      asrProvider: creds.asrProvider,
      hasAsrKey: Boolean(creds.asrApiKey),
      hasDeepseekKey: Boolean(creds.deepseekApiKey),
      deepseekProvider: creds.deepseekProvider,
      usingFallbackModel: usingFallback,
      activeLlmModel: modelId,
      fallbackModel: creds.fallbackModel,
      fallbackWarning,
      turnstileSiteKey: this.turnstileSiteKey,
      turnstileRequired: Boolean(this.turnstileSecretKey),
      demoAvailable: this.isDemoAvailable(),
    };
    if (creds.mode === "custom") {
      status.customKeyMasked = {
        asr: maskSecret(creds.asrApiKey),
        deepseek: creds.deepseekApiKey ? maskSecret(creds.deepseekApiKey) : undefined,
      };
    }
    return status;
  }

  setCustomKeys(
    sid: string,
    input: {
      asrProvider?: string;
      asrApiKey?: string;
      deepseekApiKey?: string;
      deepseekProvider?: string;
    }
  ): { ok: true; status: AuthStatus } | { ok: false; httpStatus: number; code: string; error: string } {
    const provider = input.asrProvider === "aliyun" ? "aliyun" : input.asrProvider === "qianwen" ? "qianwen" : null;
    if (!provider) {
      return {
        ok: false,
        httpStatus: 400,
        code: "INVALID_PROVIDER",
        error: "asrProvider must be 'qianwen' or 'aliyun'",
      };
    }
    const asrKey = (input.asrApiKey || "").trim();
    if (asrKey.length < 8) {
      return {
        ok: false,
        httpStatus: 400,
        code: "INVALID_API_KEY",
        error: "A valid Qianwen / Aliyun API key is required for speech recognition",
      };
    }
    const dsProvider: DeepSeekProvider =
      input.deepseekProvider === "opencode" ? "opencode" : "official";
    const dsKey = (input.deepseekApiKey || "").trim();
    if (dsKey && dsKey.length < 8) {
      return {
        ok: false,
        httpStatus: 400,
        code: "INVALID_DEEPSEEK_KEY",
        error: "DeepSeek API key looks too short",
      };
    }

    const creds = customCredentials({
      asrProvider: provider as AsrProvider,
      asrApiKey: asrKey,
      deepseekApiKey: dsKey,
      deepseekProvider: dsProvider,
    });
    this.sessions.set(sid, { creds, updatedAt: Date.now() });
    return { ok: true, status: this.getStatus(sid) };
  }

  clearSession(sid: string | null): AuthStatus {
    if (sid) this.sessions.delete(sid);
    return this.getStatus(sid);
  }

  async unlockWithPassword(
    sid: string,
    ip: string,
    input: { password?: string; turnstileToken?: string }
  ): Promise<UnlockResult> {
    if (!this.isDemoAvailable()) {
      return {
        ok: false,
        httpStatus: 503,
        code: "DEMO_DISABLED",
        error: "Shared demo keys are not configured on this server",
      };
    }

    // Per-IP sliding window failure rate limit
    const now = Date.now();
    const recent = (this.failures.get(ip) ?? []).filter((t) => now - t < UNLOCK_WINDOW_MS);
    if (recent.length >= UNLOCK_MAX_FAILURES) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + UNLOCK_WINDOW_MS - now) / 1000));
      return {
        ok: false,
        httpStatus: 429,
        code: "RATE_LIMITED",
        error: "Too many failed attempts. Please try again later.",
        retryAfterSec,
      };
    }

    // Verify Cloudflare Turnstile when secret is configured
    if (this.turnstileSecretKey) {
      const token = (input.turnstileToken || "").trim();
      if (!token) {
        return {
          ok: false,
          httpStatus: 400,
          code: "TURNSTILE_REQUIRED",
          error: "Please complete the Cloudflare Turnstile verification first",
        };
      }
      const check = await this.verifyTurnstile(token, ip, this.turnstileSecretKey).catch(() => ({
        ok: false,
        codes: ["network-error"],
      }));
      if (!check.ok) {
        recent.push(now);
        this.failures.set(ip, recent);
        return {
          ok: false,
          httpStatus: 400,
          code: "TURNSTILE_FAILED",
          error: "Human verification failed. Please retry.",
        };
      }
    }

    const password = (input.password || "").trim();
    if (!password || !safeEqual(password, this.demoPassword)) {
      recent.push(now);
      this.failures.set(ip, recent);
      return {
        ok: false,
        httpStatus: 401,
        code: "INVALID_PASSWORD",
        error: "Incorrect password",
      };
    }

    this.failures.delete(ip);
    const creds = this.getServerCreds("demo");
    this.sessions.set(sid, { creds, updatedAt: Date.now() });
    return { ok: true, status: this.getStatus(sid) };
  }
}

export const cloudAuth = new SessionManager();

/** Reference metadata for frontend UI options (never contains secrets). */
export const PROVIDER_CATALOG = {
  asrProviders: [
    {
      id: "qianwen" as const,
      name: "千问 AI 平台",
      nameEn: "Qianwen AI Platform",
      host: "maas.qianwenaiapi.com",
      recommended: true,
    },
    {
      id: "aliyun" as const,
      name: "阿里云",
      nameEn: "Alibaba Cloud",
      host: "dashscope.aliyuncs.com",
      recommended: false,
    },
  ],
  deepseekProviders: [
    {
      id: "official" as const,
      name: "DeepSeek 官方 API",
      nameEn: "DeepSeek Official API",
      host: DEEPSEEK_ENDPOINTS.official.baseUrl,
    },
    {
      id: "opencode" as const,
      name: "OpenCode Go",
      nameEn: "OpenCode Go",
      host: DEEPSEEK_ENDPOINTS.opencode.baseUrl,
    },
  ],
};
