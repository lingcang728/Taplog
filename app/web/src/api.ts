import type { LiveQuestion, ResolvedCitation, TalkDetailResponse, TalkMeta } from "./types";

export function fmtMs(ms: number): string {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export async function fetchTalks(): Promise<TalkMeta[]> {
  const r = await fetch("/api/talks");
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  return j.talks || [];
}

export async function fetchTalkDetail(id: string): Promise<TalkDetailResponse> {
  const r = await fetch(`/api/talks/${encodeURIComponent(id)}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function createLiveTalk(opts: {
  title: string;
  sourceType: "mic" | "system";
  hasVideo: boolean;
}): Promise<TalkMeta> {
  const r = await fetch("/api/talks/live", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()).talk;
}

export async function importLocalTalk(opts: {
  title?: string;
  speaker?: string;
  mediaPath: string;
  srtPath?: string;
  autoRewrite?: boolean;
}): Promise<TalkMeta> {
  const r = await fetch("/api/talks/import-local", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  if (!r.ok) {
    const j = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    throw new Error(j.error || `HTTP ${r.status}`);
  }
  return (await r.json()).talk;
}

export async function importUploadTalk(file: File, title: string): Promise<TalkMeta> {
  const r = await fetch("/api/talks/import-upload", {
    method: "POST",
    headers: {
      "X-File-Name": encodeURIComponent(file.name),
      "X-Talk-Title": encodeURIComponent(title || file.name),
    },
    body: file,
  });
  if (!r.ok) throw new Error(await r.text());
  return (await r.json()).talk;
}

export async function triggerRewrite(id: string, model?: string): Promise<void> {
  const r = await fetch(`/api/talks/${encodeURIComponent(id)}/rewrite`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (!r.ok) throw new Error(await r.text());
}

export async function freezeTalkNote(id: string): Promise<void> {
  const r = await fetch(`/api/talks/${encodeURIComponent(id)}/freeze`, {
    method: "POST",
  });
  if (!r.ok) throw new Error(await r.text());
}

export async function deleteTalkById(id: string): Promise<void> {
  const r = await fetch(`/api/talks/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!r.ok) throw new Error(await r.text());
}

export async function streamQa(
  talkId: string,
  payload: { question: string; saveLive?: boolean; askedAtMs?: number },
  handlers: {
    onThinking?: (delta: string) => void;
    onDelta?: (delta: string) => void;
    onDone?: (res: {
      answer: string;
      thinkingSummary: string;
      citations: ResolvedCitation[];
      savedQuestion?: LiveQuestion | null;
    }) => void;
    onError?: (msg: string) => void;
  }
): Promise<void> {
  const resp = await fetch(`/api/talks/${encodeURIComponent(talkId)}/qa`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!resp.ok || !resp.body) {
    handlers.onError?.(`Q&A request failed (${resp.status})`);
    return;
  }
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let currentEvent = "message";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        try {
          const obj = JSON.parse(line.slice(5).trim());
          if (currentEvent === "thinking") handlers.onThinking?.(obj.delta || "");
          else if (currentEvent === "delta") handlers.onDelta?.(obj.delta || "");
          else if (currentEvent === "done") handlers.onDone?.(obj);
          else if (currentEvent === "error") handlers.onError?.(obj.error || "Unknown error");
        } catch {}
      }
    }
  }
}
