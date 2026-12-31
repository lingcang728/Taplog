import assert from "node:assert/strict";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, test } from "node:test";
import { SessionManager } from "../src/cloud.js";
import {
  activeLlmModelId,
  createPiModel,
  customCredentials,
  DATA_DIR,
  DEFAULT_FALLBACK_MODEL,
  getActiveAsrConfig,
  PROVIDER_ENDPOINTS,
  runWithContext,
  SAMPLES_DIR,
} from "../src/config.js";
import { createAppServer } from "../src/index.js";

const cleanupDirs: string[] = [];
after(() => {
  for (const dir of cleanupDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createTempSample(id: string): string {
  const dir = path.join(SAMPLES_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  cleanupDirs.push(dir);
  fs.writeFileSync(
    path.join(dir, "meta.json"),
    JSON.stringify({
      id,
      title: "Sample Distributed Talk",
      createdAt: "2026-12-23T14:17:06.929Z",
      durationMs: 12000,
      language: "en",
      sourceType: "import",
      mediaFile: "media.mp4",
      hasVideo: true,
      status: "ready",
      hasLiveNote: false,
      hasFinalNote: true,
      hasFrozenNote: false,
    }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "transcript.jsonl"),
    JSON.stringify({ id: 1, startMs: 0, endMs: 4000, text: "Hello distributed systems." }) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "note.final.json"),
    JSON.stringify({
      version: "final",
      generatedAt: "2026-12-23T14:20:00.000Z",
      sections: [{ id: "s1", title: "Intro" }],
      blocks: [
        {
          id: "b1",
          section: "s1",
          title: "Overview",
          topic: "intro",
          ui: '<Text s="1-1">Hello distributed systems.</Text>',
          plain: [{ text: "Hello distributed systems.", s: [1, 1] }],
          sources: [{ sentences: [1, 1], kind: "main" }],
          rev: 1,
        },
      ],
    }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(dir, "suggestions.json"),
    JSON.stringify({
      key: "final:1:1",
      questions: ["Why does polling fail?"],
    }),
    "utf8"
  );
  fs.writeFileSync(path.join(dir, "media.mp4"), Buffer.from("0123456789abcdef"));
  return dir;
}

function cookieFrom(res: Response): string {
  const setCookie = res.headers.get("set-cookie");
  assert.ok(setCookie, "expected Set-Cookie header");
  return setCookie.split(";")[0];
}

test("provider routing: Qianwen AI Platform and Aliyun endpoints with Qwen 3.8 Flash fallback", () => {
  // Qianwen AI Platform without DeepSeek -> falls back to qwen3.8-flash on maas.qianwenaiapi.com
  const qianwenNoDs = customCredentials({
    asrProvider: "qianwen",
    asrApiKey: "sk-qianwen-test-1234",
  });
  runWithContext({ workspaceId: "ws_test1", creds: qianwenNoDs }, () => {
    const asr = getActiveAsrConfig();
    assert.equal(asr.provider, "qianwen");
    assert.equal(asr.nativeBaseUrl, PROVIDER_ENDPOINTS.qianwen.nativeBaseUrl);
    assert.equal(asr.wsUrl, PROVIDER_ENDPOINTS.qianwen.asrWsUrl);
    assert.equal(asr.streamingModel, "qwen-audio-3.1-asr-flash-streaming");
    assert.equal(asr.filetransModel, "qwen-audio-3.1-asr-flash-filetrans");

    const resolved = activeLlmModelId("deepseek-v4.1-flash");
    assert.equal(resolved.modelId, DEFAULT_FALLBACK_MODEL);
    assert.equal(resolved.modelId, "qwen3.8-flash");
    assert.equal(resolved.usingFallback, true);

    const { model, apiKey, usingFallback } = createPiModel("deepseek-v4.1-flash");
    assert.equal(usingFallback, true);
    assert.equal(model.id, "qwen3.8-flash");
    assert.equal(model.baseUrl, PROVIDER_ENDPOINTS.qianwen.baseUrl);
    assert.equal(apiKey, "sk-qianwen-test-1234");
    assert.deepEqual(model.input, ["text", "image"]);
  });

  // Aliyun key with DeepSeek Official key -> ASR uses Aliyun, LLM uses DeepSeek without fallback
  const aliyunWithDs = customCredentials({
    asrProvider: "aliyun",
    asrApiKey: "sk-aliyun-test-5678",
    deepseekApiKey: "sk-ds-official-9999",
    deepseekProvider: "official",
  });
  runWithContext({ workspaceId: "ws_test2", creds: aliyunWithDs }, () => {
    const asr = getActiveAsrConfig();
    assert.equal(asr.provider, "aliyun");
    assert.equal(asr.nativeBaseUrl, PROVIDER_ENDPOINTS.aliyun.nativeBaseUrl);
    assert.equal(asr.wsUrl, PROVIDER_ENDPOINTS.aliyun.asrWsUrl);

    const { model, apiKey, usingFallback } = createPiModel("deepseek-v4.1-flash");
    assert.equal(usingFallback, false);
    assert.equal(model.id, "deepseek-flash");
    assert.equal(model.baseUrl, "https://api.deepseek.com");
    assert.equal(apiKey, "sk-ds-official-9999");
  });
});

test("cloud HTTP server: samples are read-only, keys are isolated, Turnstile + password unlock works", async () => {
  const sampleId = `sample-test-${process.pid}`;
  createTempSample(sampleId);

  const turnstileCalls: { token: string; ip: string }[] = [];
  const auth = new SessionManager({
    cloudMode: true,
    demoPassword: "group9-secret-pass",
    turnstileSiteKey: "0x4AAAAAAA-test-site-key",
    turnstileSecretKey: "0x4AAAAAAA-test-secret",
    sessionSecret: "test-session-signing-secret-123456",
    serverCreds: () => ({
      mode: "demo",
      asrProvider: "qianwen",
      asrApiKey: "sk-server-qianwen-secret",
      qianwenBaseUrl: PROVIDER_ENDPOINTS.qianwen.baseUrl,
      qianwenNativeBaseUrl: PROVIDER_ENDPOINTS.qianwen.nativeBaseUrl,
      qianwenAsrWsUrl: PROVIDER_ENDPOINTS.qianwen.asrWsUrl,
      deepseekProvider: "official",
      deepseekApiKey: "sk-server-ds-secret",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekModel: "deepseek-flash",
      fallbackModel: DEFAULT_FALLBACK_MODEL,
    }),
    verifyTurnstile: async (token, ip) => {
      turnstileCalls.push({ token, ip });
      return { ok: token === "valid-turnstile-token" };
    },
  });

  const { server, wss } = createAppServer(auth);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Visitor A opens app without any key: gets cookie, can read sample talks, media, and suggestions
    const rStatusA = await fetch(`${base}/api/auth/status`);
    assert.equal(rStatusA.status, 200);
    const cookieA = cookieFrom(rStatusA);
    const sidA = auth.readSid({ headers: { cookie: cookieA } } as any);
    assert.ok(sidA);
    cleanupDirs.push(path.join(DATA_DIR, "workspaces", sidA));

    const statusA = (await rStatusA.json()) as any;
    assert.equal(statusA.cloudMode, true);
    assert.equal(statusA.mode, "none");
    assert.equal(statusA.canUseAi, false);
    assert.equal(statusA.turnstileRequired, true);
    assert.equal(statusA.turnstileSiteKey, "0x4AAAAAAA-test-site-key");
    assert.equal(statusA.demoAvailable, true);

    const rTalks = await fetch(`${base}/api/talks`, { headers: { cookie: cookieA } });
    assert.equal(rTalks.status, 200);
    const talksBody = (await rTalks.json()) as any;
    const sample = talksBody.talks.find((t: any) => t.id === sampleId);
    assert.ok(sample, "sample talk should be listed");
    assert.equal(sample.isSample, true);
    assert.equal(sample.readonly, true);

    const rDetail = await fetch(`${base}/api/talks/${sampleId}`, { headers: { cookie: cookieA } });
    assert.equal(rDetail.status, 200);
    const detail = (await rDetail.json()) as any;
    assert.equal(detail.finalNote.blocks.length, 1);

    const rMedia = await fetch(`${base}/api/talks/${sampleId}/media`, {
      headers: { cookie: cookieA, Range: "bytes=0-3" },
    });
    assert.equal(rMedia.status, 206);
    assert.equal(await rMedia.text(), "0123");

    const rSuggest = await fetch(`${base}/api/talks/${sampleId}/suggest`, { headers: { cookie: cookieA } });
    assert.equal(rSuggest.status, 200);
    assert.deepEqual((await rSuggest.json()).questions, ["Why does polling fail?"]);

    // 2. Unauthenticated visitor cannot run AI actions or mutate sample talks
    const rLiveNoKey = await fetch(`${base}/api/talks/live`, {
      method: "POST",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "My talk" }),
    });
    assert.equal(rLiveNoKey.status, 401);
    assert.equal((await rLiveNoKey.json()).code, "KEY_REQUIRED");

    const rDelSample = await fetch(`${base}/api/talks/${sampleId}`, {
      method: "DELETE",
      headers: { cookie: cookieA },
    });
    assert.equal(rDelSample.status, 403);
    assert.equal((await rDelSample.json()).code, "SAMPLE_READONLY");

    const rRenameSample = await fetch(`${base}/api/talks/${sampleId}`, {
      method: "PATCH",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Hacked" }),
    });
    assert.equal(rRenameSample.status, 403);
    assert.equal((await rRenameSample.json()).code, "SAMPLE_READONLY");

    const rImportLocal = await fetch(`${base}/api/talks/import-local`, {
      method: "POST",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ mediaPath: "/etc/passwd" }),
    });
    assert.equal(rImportLocal.status, 403);
    assert.equal((await rImportLocal.json()).code, "LOCAL_ONLY");

    // 3. Visitor A configures custom Qianwen key WITHOUT DeepSeek -> fallback to qwen3.8-flash + warning
    const rSetKeys = await fetch(`${base}/api/auth/keys`, {
      method: "PUT",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({
        asrProvider: "qianwen",
        asrApiKey: "sk-userA-qianwen-key-9999",
      }),
    });
    assert.equal(rSetKeys.status, 200);
    const keyStatus = (await rSetKeys.json()) as any;
    assert.equal(keyStatus.mode, "custom");
    assert.equal(keyStatus.canUseAi, true);
    assert.equal(keyStatus.hasAsrKey, true);
    assert.equal(keyStatus.hasDeepseekKey, false);
    assert.equal(keyStatus.usingFallbackModel, true);
    assert.equal(keyStatus.fallbackWarning, true);
    assert.equal(keyStatus.activeLlmModel, "qwen3.8-flash");
    assert.ok(!JSON.stringify(keyStatus).includes("sk-userA-qianwen-key-9999"), "must never leak raw key");

    // Visitor A creates a talk and changes settings
    const rLiveA = await fetch(`${base}/api/talks/live`, {
      method: "POST",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Visitor A Recording" }),
    });
    assert.equal(rLiveA.status, 201);
    const talkA = ((await rLiveA.json()) as any).talk;

    await fetch(`${base}/api/settings`, {
      method: "PUT",
      headers: { cookie: cookieA, "Content-Type": "application/json" },
      body: JSON.stringify({ noteLang: "en", detail: "short" }),
    });

    // 4. Visitor B opens app separately: has no keys, cannot see Visitor A's talk or settings
    const rStatusB = await fetch(`${base}/api/auth/status`);
    const cookieB = cookieFrom(rStatusB);
    const sidB = auth.readSid({ headers: { cookie: cookieB } } as any);
    assert.ok(sidB && sidB !== sidA);
    cleanupDirs.push(path.join(DATA_DIR, "workspaces", sidB));

    assert.equal(((await rStatusB.json()) as any).mode, "none");

    const rTalksB = await fetch(`${base}/api/talks`, { headers: { cookie: cookieB } });
    const talksB = ((await rTalksB.json()) as any).talks;
    assert.ok(!talksB.some((t: any) => t.id === talkA.id), "Visitor B must not see Visitor A's talk");
    assert.ok(talksB.some((t: any) => t.id === sampleId), "Visitor B still sees preloaded sample");

    const rTalkAByB = await fetch(`${base}/api/talks/${talkA.id}`, { headers: { cookie: cookieB } });
    assert.equal(rTalkAByB.status, 404);

    const rSettingsB = await fetch(`${base}/api/settings`, { headers: { cookie: cookieB } });
    assert.equal(((await rSettingsB.json()) as any).noteLang, "talk");

    // 5. Visitor B tries Turnstile + password unlock
    const rNoToken = await fetch(`${base}/api/auth/unlock`, {
      method: "POST",
      headers: { cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ password: "group9-secret-pass" }),
    });
    assert.equal(rNoToken.status, 400);
    assert.equal((await rNoToken.json()).code, "TURNSTILE_REQUIRED");

    const rBadToken = await fetch(`${base}/api/auth/unlock`, {
      method: "POST",
      headers: { cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ password: "group9-secret-pass", turnstileToken: "bad-token" }),
    });
    assert.equal(rBadToken.status, 400);
    assert.equal((await rBadToken.json()).code, "TURNSTILE_FAILED");

    const rBadPass = await fetch(`${base}/api/auth/unlock`, {
      method: "POST",
      headers: { cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ password: "wrong", turnstileToken: "valid-turnstile-token" }),
    });
    assert.equal(rBadPass.status, 401);
    assert.equal((await rBadPass.json()).code, "INVALID_PASSWORD");

    const rUnlockOk = await fetch(`${base}/api/auth/unlock`, {
      method: "POST",
      headers: { cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ password: "group9-secret-pass", turnstileToken: "valid-turnstile-token" }),
    });
    assert.equal(rUnlockOk.status, 200);
    const unlocked = (await rUnlockOk.json()) as any;
    assert.equal(unlocked.mode, "demo");
    assert.equal(unlocked.canUseAi, true);
    assert.equal(unlocked.usingFallbackModel, false);
    assert.equal(unlocked.activeLlmModel, "deepseek-flash");
    assert.ok(!JSON.stringify(unlocked).includes("sk-server-"), "must never leak server keys");
    assert.equal(turnstileCalls.length, 3);

    // Even after unlocking demo keys, preloaded samples remain read-only
    const rRewriteSample = await fetch(`${base}/api/talks/${sampleId}/rewrite`, {
      method: "POST",
      headers: { cookie: cookieB, "Content-Type": "application/json" },
      body: JSON.stringify({ again: true }),
    });
    assert.equal(rRewriteSample.status, 403);
    assert.equal((await rRewriteSample.json()).code, "SAMPLE_READONLY");
  } finally {
    wss.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("cloud unlock enforces IP rate limiting after repeated failures", async () => {
  const auth = new SessionManager({
    cloudMode: true,
    demoPassword: "correct-password",
    turnstileSecretKey: "",
    sessionSecret: "rate-limit-secret",
    serverCreds: () => ({
      mode: "demo",
      asrProvider: "qianwen",
      asrApiKey: "sk-server-key",
      qianwenBaseUrl: PROVIDER_ENDPOINTS.qianwen.baseUrl,
      qianwenNativeBaseUrl: PROVIDER_ENDPOINTS.qianwen.nativeBaseUrl,
      qianwenAsrWsUrl: PROVIDER_ENDPOINTS.qianwen.asrWsUrl,
      deepseekProvider: "official",
      deepseekApiKey: "",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekModel: "deepseek-flash",
      fallbackModel: DEFAULT_FALLBACK_MODEL,
    }),
  });

  for (let i = 0; i < 10; i++) {
    const res = await auth.unlockWithPassword("ws_1234567890abcdef", "1.2.3.4", { password: "wrong" });
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.httpStatus, 401);
  }
  const blocked = await auth.unlockWithPassword("ws_1234567890abcdef", "1.2.3.4", {
    password: "correct-password",
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.httpStatus, 429);
    assert.equal(blocked.code, "RATE_LIMITED");
  }
});
