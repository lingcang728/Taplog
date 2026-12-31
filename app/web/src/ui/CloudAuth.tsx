import { animate } from "motion";
import { useEffect, useRef, useState } from "react";
import { api, ApiError } from "../api";
import {
  type AuthModalRequest,
  openAuthModal,
  refreshAuth,
  registerAuthModal,
  setAuthStatus,
  useAuth,
} from "../lib/auth";
import { reduced, spring } from "../lib/motion";
import { lang, T } from "../lib/text";
import type { AsrProvider, AuthStatus } from "../types";
import { Glass } from "./Glass";
import { Icon } from "./Icon";

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: "light" | "dark" | "auto";
      language?: string;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    }
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let turnstileScriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-turnstile="1"]');
    const done = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error("Turnstile unavailable"));
    };
    if (existing) {
      existing.addEventListener("load", done, { once: true });
      existing.addEventListener("error", () => reject(new Error("Turnstile script failed")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.defer = true;
    script.dataset.turnstile = "1";
    script.onload = done;
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error("Turnstile script failed"));
    };
    document.head.appendChild(script);
  });
  return turnstileScriptPromise;
}

function TurnstileWidget({
  siteKey,
  resetNonce,
  onToken,
}: {
  siteKey: string;
  resetNonce: number;
  onToken: (token: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    onTokenRef.current("");
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !host.current) return;
        host.current.innerHTML = "";
        widgetId.current = ts.render(host.current, {
          sitekey: siteKey,
          theme: "light",
          language: lang === "en" ? "en" : "zh-cn",
          callback: (token) => onTokenRef.current(token),
          "expired-callback": () => onTokenRef.current(""),
          "error-callback": () => onTokenRef.current(""),
        });
        setState("ready");
      })
      .catch(() => {
        if (!cancelled) setState("error");
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetId.current);
        } catch {
          // Ignore teardown errors.
        }
      }
      widgetId.current = null;
    };
  }, [siteKey]);

  useEffect(() => {
    if (resetNonce > 0 && widgetId.current && window.turnstile) {
      onTokenRef.current("");
      try {
        window.turnstile.reset(widgetId.current);
      } catch {
        // Ignore reset errors.
      }
    }
  }, [resetNonce]);

  return (
    <div className="auth-turnstile">
      {state === "loading" && <span className="auth-hint">{T.authTurnstileLoading}</span>}
      {state === "error" && <span className="auth-err">{T.authTurnstileFailedLoad}</span>}
      <div ref={host} className="auth-turnstile-slot" />
    </div>
  );
}

function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === "TURNSTILE_REQUIRED") return T.authErrTurnstileReq;
    if (err.code === "TURNSTILE_FAILED") return T.authErrTurnstileFail;
    if (err.code === "INVALID_PASSWORD") return T.authErrBadPassword;
    if (err.code === "RATE_LIMITED") return T.authErrRateLimit(err.retryAfterSec);
    if (err.code === "INVALID_API_KEY") return T.authErrBadAsrKey;
    if (err.code === "INVALID_DEEPSEEK_KEY") return T.authErrBadDsKey;
    return err.message || T.authErrGeneric;
  }
  return T.authErrGeneric;
}

function providerLabel(p: AsrProvider): string {
  return p === "aliyun" ? T.authProviderAliyun : T.authProviderQianwen;
}

function AuthModalBody({
  status,
  initialTab,
  onSuccess,
  onClose,
}: {
  status: AuthStatus;
  initialTab?: "unlock" | "custom";
  onSuccess: (next: AuthStatus) => void;
  onClose: () => void;
}) {
  const defaultTab: "unlock" | "custom" =
    initialTab ?? (status.mode === "custom" ? "custom" : status.demoAvailable ? "unlock" : "custom");
  const [tab, setTab] = useState<"unlock" | "custom">(defaultTab);

  // Unlock with team password + Turnstile
  const [password, setPassword] = useState("");
  const [turnstileToken, setTurnstileToken] = useState("");
  const [resetNonce, setResetNonce] = useState(0);

  // Custom BYOK
  const [asrProvider, setAsrProvider] = useState<AsrProvider>(status.asrProvider || "qianwen");
  const [asrApiKey, setAsrApiKey] = useState("");
  const [deepseekApiKey, setDeepseekApiKey] = useState("");
  const [deepseekProvider, setDeepseekProvider] = useState<"official" | "opencode">(
    status.deepseekProvider === "opencode" ? "opencode" : "official"
  );
  const [showAsr, setShowAsr] = useState(false);
  const [showDs, setShowDs] = useState(false);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submitUnlock(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (status.turnstileRequired && status.turnstileSiteKey && !turnstileToken) {
      setErr(T.authErrTurnstileReq);
      return;
    }
    if (!password.trim()) {
      setErr(T.authErrBadPassword);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const next = await api.unlock({
        password: password.trim(),
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      setAuthStatus(next);
      onSuccess(next);
    } catch (error) {
      setErr(errorText(error));
      setResetNonce((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function submitCustom(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (asrApiKey.trim().length < 8) {
      setErr(T.authErrBadAsrKey);
      return;
    }
    if (deepseekApiKey.trim() && deepseekApiKey.trim().length < 8) {
      setErr(T.authErrBadDsKey);
      return;
    }
    setBusy(true);
    setErr("");
    try {
      const next = await api.saveKeys({
        asrProvider,
        asrApiKey: asrApiKey.trim(),
        deepseekApiKey: deepseekApiKey.trim() || undefined,
        deepseekProvider,
      });
      setAuthStatus(next);
      onSuccess(next);
    } catch (error) {
      setErr(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function clearKeys() {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      const next = await api.clearAuth();
      setAuthStatus(next);
      setPassword("");
      setAsrApiKey("");
      setDeepseekApiKey("");
      setResetNonce((n) => n + 1);
    } catch (error) {
      setErr(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-body">
      <div className="auth-head">
        <div className="auth-head-text">
          <h2 id="auth-dlg-title">{T.authTitle}</h2>
          <p>{T.authSub}</p>
        </div>
        <button type="button" className="round auth-close" data-glass-host="" aria-label={T.close} title={T.close} onClick={onClose}>
          <Glass />
          <Icon n="x" />
        </button>
      </div>

      {status.canUseAi && (
        <div className={`auth-banner ${status.fallbackWarning ? "warn" : "ok"}`}>
          <div className="auth-banner-top">
            <Icon n={status.fallbackWarning ? "triangle-alert" : "shield-check"} />
            <div className="auth-banner-info">
              <b>
                {status.mode === "demo"
                  ? T.authCurrentDemo
                  : T.authCurrentCustom(providerLabel(status.asrProvider))}
              </b>
              <span>
                {T.authCurrentModel(status.activeLlmModel)}
                {status.customKeyMasked?.asr ? ` · ${status.customKeyMasked.asr}` : ""}
              </span>
            </div>
            <button type="button" className="chip small" disabled={busy} onClick={clearKeys}>
              {T.authClearBtn}
            </button>
          </div>
          {status.fallbackWarning && <p className="auth-banner-note">{T.authFallbackWarn}</p>}
        </div>
      )}

      {status.demoAvailable && (
        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "unlock"}
            className={`chip ${tab === "unlock" ? "on" : ""}`}
            onClick={() => (setTab("unlock"), setErr(""))}
          >
            <Icon n="lock-keyhole-open" />
            {T.authTabUnlock}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "custom"}
            className={`chip ${tab === "custom" ? "on" : ""}`}
            onClick={() => (setTab("custom"), setErr(""))}
          >
            <Icon n="key-round" />
            {T.authTabCustom}
          </button>
        </div>
      )}

      {tab === "unlock" && status.demoAvailable ? (
        <form className="auth-form" onSubmit={submitUnlock}>
          <p className="auth-desc">{T.authUnlockDesc}</p>

          {status.turnstileRequired && status.turnstileSiteKey && (
            <div className="auth-field">
              <label>{T.authTurnstileLabel}</label>
              <TurnstileWidget
                siteKey={status.turnstileSiteKey}
                resetNonce={resetNonce}
                onToken={(tok) => {
                  setTurnstileToken(tok);
                  if (tok) setErr("");
                }}
              />
            </div>
          )}

          <div className="auth-field">
            <label htmlFor="auth-password">{T.authPasswordLabel}</label>
            <div className="field-wrap">
              <input
                id="auth-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => (setPassword(e.target.value), setErr(""))}
                placeholder={T.authPasswordPlaceholder}
              />
            </div>
          </div>

          {err && (
            <p className="auth-err" role="alert">
              <Icon n="circle-alert" />
              {err}
            </p>
          )}

          <div className="auth-actions">
            <button type="button" className="pill only quiet" data-glass-host="" onClick={onClose}>
              <Glass />
              {T.cancel}
            </button>
            <button
              type="submit"
              className="pill only main"
              data-glass-host=""
              disabled={busy || (status.turnstileRequired && Boolean(status.turnstileSiteKey) && !turnstileToken)}
            >
              <Glass />
              {busy ? T.authUnlocking : T.authUnlockBtn}
            </button>
          </div>
        </form>
      ) : (
        <form className="auth-form" onSubmit={submitCustom}>
          <div className="auth-field">
            <label>{T.authProviderLabel}</label>
            <div className="auth-choices" role="radiogroup" aria-label={T.authProviderLabel}>
              {(["qianwen", "aliyun"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  role="radio"
                  aria-checked={asrProvider === p}
                  className={`chip ${asrProvider === p ? "on" : ""}`}
                  onClick={() => setAsrProvider(p)}
                >
                  {p === "qianwen" ? T.authProviderQianwen : T.authProviderAliyun}
                </button>
              ))}
            </div>
          </div>

          <div className="auth-field">
            <label htmlFor="auth-asr-key">{T.authAsrKeyLabel}</label>
            <div className="field-wrap">
              <input
                id="auth-asr-key"
                type={showAsr ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                value={asrApiKey}
                onChange={(e) => (setAsrApiKey(e.target.value), setErr(""))}
                placeholder={T.authAsrKeyPlaceholder}
              />
              <button
                type="button"
                className="field-eye"
                aria-label={showAsr ? T.hideSecret : T.showSecret}
                onClick={() => setShowAsr((x) => !x)}
              >
                <Icon n={showAsr ? "eye-off" : "eye"} />
              </button>
            </div>
          </div>

          <div className="auth-field">
            <label htmlFor="auth-ds-key">{T.authDeepseekLabel}</label>
            <div className="field-wrap">
              <input
                id="auth-ds-key"
                type={showDs ? "text" : "password"}
                autoComplete="off"
                spellCheck={false}
                value={deepseekApiKey}
                onChange={(e) => (setDeepseekApiKey(e.target.value), setErr(""))}
                placeholder={T.authDeepseekPlaceholder}
              />
              <button
                type="button"
                className="field-eye"
                aria-label={showDs ? T.hideSecret : T.showSecret}
                onClick={() => setShowDs((x) => !x)}
              >
                <Icon n={showDs ? "eye-off" : "eye"} />
              </button>
            </div>
          </div>

          {deepseekApiKey.trim() ? (
            <div className="auth-field">
              <label>{T.authDeepseekProviderLabel}</label>
              <div className="auth-choices" role="radiogroup" aria-label={T.authDeepseekProviderLabel}>
                {(["official", "opencode"] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={deepseekProvider === p}
                    className={`chip ${deepseekProvider === p ? "on" : ""}`}
                    onClick={() => setDeepseekProvider(p)}
                  >
                    {p === "official" ? T.authDeepseekOfficial : T.authDeepseekOpencode}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="auth-warn" role="note">
              <Icon n="triangle-alert" />
              <span>{T.authFallbackWarn}</span>
            </div>
          )}

          <p className="auth-privacy">{T.authPrivacyNote}</p>

          {err && (
            <p className="auth-err" role="alert">
              <Icon n="circle-alert" />
              {err}
            </p>
          )}

          <div className="auth-actions">
            <button type="button" className="pill only quiet" data-glass-host="" onClick={onClose}>
              <Glass />
              {T.cancel}
            </button>
            <button type="submit" className="pill only main" data-glass-host="" disabled={busy}>
              <Glass />
              {busy ? T.authSaving : T.authSaveBtn}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function CloudAuthHost() {
  const status = useAuth();
  const [req, setReq] = useState<AuthModalRequest | null>(null);
  const box = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    registerAuthModal((next) => setReq(next ?? {}));
    return () => registerAuthModal(null);
  }, []);

  useEffect(() => {
    const b = box.current;
    if (!req || !b) return;
    if (!b.open) b.showModal();
    if (!reduced()) {
      animate(b, { opacity: [0, 1], scale: [1.06, 1] }, spring(["control", { duration: 0.32, bounce: 0.06 }]));
    }
  }, [req]);

  const leave = async (after?: () => void) => {
    const b = box.current;
    if (b) {
      b.classList.add("leaving");
      await animate(b, { opacity: 0, scale: 0.96 }, { duration: reduced() ? 0 : 0.16, ease: "easeIn" }).finished;
      if (b.open) b.close();
      b.classList.remove("leaving");
    }
    setReq(null);
    after?.();
  };

  if (!req || !status) return null;

  return (
    <dialog
      ref={box}
      className="dlg auth-dlg"
      aria-labelledby="auth-dlg-title"
      onCancel={(e) => {
        e.preventDefault();
        void leave();
      }}
      onClick={(e) => {
        if (e.target === box.current) void leave();
      }}
    >
      <div className="morph-in">
        <AuthModalBody
          status={status}
          initialTab={req.tab}
          onClose={() => void leave()}
          onSuccess={() => {
            const cont = req.onReady;
            void leave(cont);
          }}
        />
      </div>
    </dialog>
  );
}

/** Compact top-bar pill shown on Home only in cloud mode. */
export function AuthButton() {
  const status = useAuth();
  useEffect(() => {
    void refreshAuth();
  }, []);
  if (!status?.cloudMode) return null;

  const cls =
    !status.canUseAi
      ? "auth-pill locked"
      : status.fallbackWarning
        ? "auth-pill warn"
        : "auth-pill ready";
  const icon =
    !status.canUseAi
      ? "key-round"
      : status.fallbackWarning
        ? "triangle-alert"
        : status.mode === "demo"
          ? "shield-check"
          : "key-round";
  const label =
    !status.canUseAi
      ? T.authBtnLocked
      : status.fallbackWarning
        ? T.authBtnFallback
        : status.mode === "demo"
          ? T.authBtnUnlocked
          : T.authBtnCustom;

  return (
    <button
      type="button"
      className={`pill ${cls}`}
      data-glass-host=""
      title={T.authTitle}
      onClick={() => openAuthModal()}
    >
      <Glass mirror={0} except=".rec, .recset" />
      <Icon n={icon} />
      {label}
    </button>
  );
}
