import { useEffect, useState } from "react";
import { api } from "../api";
import type { AuthStatus } from "../types";

export interface AuthModalRequest {
  /** Optional tab preference when opening. */
  tab?: "unlock" | "custom";
  /** Optional continuation callback invoked once credentials become ready. */
  onReady?: () => void;
}

let current: AuthStatus | null = null;
let inflight: Promise<AuthStatus | null> | null = null;
const listeners = new Set<(s: AuthStatus | null) => void>();
let modalOpener: ((req?: AuthModalRequest) => void) | null = null;

function emit(next: AuthStatus | null) {
  current = next;
  listeners.forEach((fn) => fn(next));
}

export function setAuthStatus(next: AuthStatus) {
  emit(next);
}

export function getAuthStatus(): AuthStatus | null {
  return current;
}

export function refreshAuth(): Promise<AuthStatus | null> {
  if (!inflight) {
    inflight = api
      .authStatus()
      .then((s) => {
        emit(s);
        return s;
      })
      .catch(() => current)
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export function registerAuthModal(opener: ((req?: AuthModalRequest) => void) | null) {
  modalOpener = opener;
}

export function openAuthModal(req?: AuthModalRequest) {
  void refreshAuth();
  modalOpener?.(req);
}

/**
 * Ensures AI credentials are ready before running a cloud AI action.
 * In local mode (or once unlocked/configured), runs immediately; otherwise opens the Cloud Auth dialog.
 */
export async function ensureAiReady(run: () => void, tab?: "unlock" | "custom"): Promise<void> {
  const status = current ?? (await refreshAuth());
  if (!status || !status.cloudMode || status.canUseAi) {
    run();
    return;
  }
  openAuthModal({ tab, onReady: run });
}

export function useAuth(): AuthStatus | null {
  const [status, setStatus] = useState<AuthStatus | null>(current);
  useEffect(() => {
    listeners.add(setStatus);
    if (!current) void refreshAuth();
    return () => {
      listeners.delete(setStatus);
    };
  }, []);
  return status;
}
