import { WebSocket } from "ws";

/** Open pages per talk. Recording and note pages listen to the same messages. */
const sockets = new Map<string, Set<WebSocket>>();

export function join(talkId: string, ws: WebSocket): void {
  if (!sockets.has(talkId)) sockets.set(talkId, new Set());
  sockets.get(talkId)!.add(ws);
  ws.on("close", () => sockets.get(talkId)?.delete(ws));
}

export function broadcast(talkId: string, msg: Record<string, unknown>): void {
  const payload = JSON.stringify(msg);
  for (const ws of sockets.get(talkId) ?? []) if (ws.readyState === WebSocket.OPEN) ws.send(payload);
}
