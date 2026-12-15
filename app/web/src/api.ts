import type { LiveQuestion, ResolvedCitation, TalkDetailResponse, TalkMeta } from "./types";

async function call<V>(path: string, init?: RequestInit): Promise<V> {
  const r = await fetch(`/api${path}`, init);
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || `HTTP ${r.status}`);
  return r.json();
}
const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

/** True when the local server does not answer at all (the dev proxy turns that into 500 or 502). */
export const noServer = (e: unknown) => e instanceof TypeError || /^HTTP 50[0-4]$/.test((e as Error).message);

export const api = {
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

export async function ask(
  id: string,
  body: { question: string; saveLive: boolean; askedAtMs: number },
  onText: (delta: string) => void
): Promise<{ answer: string; citations: ResolvedCitation[]; savedQuestion: LiveQuestion | null }> {
  const r = await fetch(`/api/talks/${id}/qa`, json("POST", body));
  if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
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
      else if (ev === "event: error") throw new Error(obj.error);
    }
  }
}
