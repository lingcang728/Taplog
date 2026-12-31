import type { AsrProvider, AuthStatus, LiveQuestion, ResolvedCitation, Settings, TalkDetailResponse, TalkMeta } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
    public retryAfterSec?: number
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function parseError(r: Response): Promise<ApiError> {
  const body = (await r.json().catch(() => null)) as
    | { error?: string; code?: string; retryAfterSec?: number }
    | null;
  return new ApiError(body?.error || `HTTP ${r.status}`, r.status, body?.code, body?.retryAfterSec);
}

async function call<V>(path: string, init?: RequestInit): Promise<V> {
  const r = await fetch(`/api${path}`, init);
  if (!r.ok) throw await parseError(r);
  return r.json();
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** True when the server does not answer at all (the dev proxy turns that into 500–504). */
export const noServer = (e: unknown) =>
  e instanceof TypeError ||
  (e instanceof ApiError && e.status >= 500 && e.status <= 504) ||
  (!(e instanceof ApiError) && /^HTTP 50[0-4]$/.test((e as Error)?.message ?? ""));

/** True when the cloud server requires an API key or password unlock before running AI. */
export const isKeyRequired = (e: unknown) =>
  e instanceof ApiError && (e.status === 401 || e.code === "KEY_REQUIRED");

export const api = {
  authStatus: () => call<AuthStatus>("/auth/status"),
  saveKeys: (body: {
    asrProvider: AsrProvider;
    asrApiKey: string;
    deepseekApiKey?: string;
    deepseekProvider?: "official" | "opencode";
  }) => call<AuthStatus>("/auth/keys", json("PUT", body)),
  clearAuth: () => call<AuthStatus>("/auth/keys", { method: "DELETE" }),
  unlock: (body: { password: string; turnstileToken?: string }) =>
    call<AuthStatus>("/auth/unlock", json("POST", body)),
  talks: () => call<{ talks: TalkMeta[] }>("/talks").then((r) => r.talks),
  talk: (id: string) => call<TalkDetailResponse>(`/talks/${id}`),
  create: (title: string, sourceType: "mic" | "system", hasVideo: boolean) =>
    call<{ talk: TalkMeta }>("/talks/live", json("POST", { title, sourceType, hasVideo })).then((r) => r.talk),
  import: (file: File) =>
    call<{ talk: TalkMeta }>("/talks/import-upload", {
      method: "POST",
      headers: { "X-File-Name": encodeURIComponent(file.name) },
      body: file,
    }).then((r) => r.talk),
  rename: (id: string, title: string) => call(`/talks/${id}`, json("PATCH", { title })),
  rewrite: (id: string, again: boolean) => call(`/talks/${id}/rewrite`, json("POST", { again })),
  /** Leaves the unfinished rewrite; the note from before stays. */
  stopRewrite: (id: string) => call(`/talks/${id}/stop`, { method: "POST" }),
  previous: (id: string) => call(`/talks/${id}/previous`, { method: "POST" }),
  settings: () => call<Settings>("/settings"),
  saveSettings: (change: Partial<Settings>) => call<Settings>("/settings", json("PUT", change)),
  remove: (id: string) => call(`/talks/${id}`, { method: "DELETE" }),
  thumb: (id: string, png: Blob) => call(`/talks/${id}/thumb`, { method: "PUT", body: png }),
};

/** Messages about a talk that is being worked on. Sends "sync" whenever it (re)connects. */
export function watch(id: string, onMessage: (m: any) => void): { close: () => void } {
  let ws: WebSocket;
  let closed = false;
  const open = () => {
    ws = new WebSocket(`${location.origin.replace("http", "ws")}/ws/talk/${id}`);
    ws.onopen = () => onMessage({ type: "sync" });
    ws.onmessage = (e) => onMessage(JSON.parse(e.data));
    ws.onclose = () => !closed && setTimeout(open, 1500);
  };
  open();
  return { close: () => ((closed = true), ws.close()) };
}

export interface AskBody {
  question: string;
  saveLive: boolean;
  askedAtMs: number;
  /** Earlier questions and answers, so a follow-up makes sense. */
  history?: { question: string; answer: string; blocks?: string[] }[];
  /** Note blocks the question is about. */
  blocks?: string[];
  /** Pictures as data: URLs. */
  images?: string[];
}

export async function ask(
  id: string,
  body: AskBody,
  onText: (delta: string) => void,
  signal?: AbortSignal
): Promise<{
  answer: string;
  blocks?: string[];
  citations: ResolvedCitation[];
  savedQuestion: LiveQuestion | null;
  model?: string;
  usingFallbackModel?: boolean;
}> {
  const r = await fetch(`/api/talks/${id}/qa`, { ...json("POST", body), signal });
  if (!r.ok) throw await parseError(r);
  if (!r.body) throw new ApiError("Empty response", 500);
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error("Answer cut off");
    buf += value;
    let end: number;
    while ((end = buf.indexOf("\n\n")) >= 0) {
      const [ev, data] = buf.slice(0, end).split("\ndata: ");
      buf = buf.slice(end + 2);
      const obj = JSON.parse(data);
      if (ev === "event: delta") onText(obj.delta);
      else if (ev === "event: done") return obj;
      else if (ev === "event: error") throw new ApiError(obj.error, obj.code === "KEY_REQUIRED" ? 401 : 500, obj.code);
    }
  }
}

/** Three example questions for the empty question panel. */
export const suggest = (id: string): Promise<string[]> =>
  fetch(`/api/talks/${id}/suggest`)
    .then((r) => (r.ok ? r.json() : { questions: [] }))
    .then((d) => d.questions ?? [])
    .catch(() => []);

/** One short predicted follow-up question shown as a TAB hint after an answer finishes. */
export const followup = (id: string, question: string, answer: string, signal?: AbortSignal): Promise<string> =>
  fetch(`/api/talks/${id}/followup`, { ...json("POST", { question, answer }), signal })
    .then((r) => (r.ok ? r.json() : { question: "" }))
    .then((d) => (typeof d.question === "string" ? d.question : ""))
    .catch(() => "");
