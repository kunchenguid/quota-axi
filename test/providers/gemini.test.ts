import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readCachedProvider,
  readReusableProviders,
  stampReadingInputs,
  writeCachedProviders,
} from "../../src/cache.js";
import { withQuotaSemantics } from "../../src/interpretation.js";
import { inputsDigest } from "../../src/lib/input-trace.js";
import {
  createGeminiAdapter,
  GEMINI_ACCESS_TOKEN_EXPIRED,
  GEMINI_ANTIGRAVITY_ACCOUNT_MISMATCH,
  GEMINI_ANTIGRAVITY_ACCOUNT_UNVERIFIED,
  GEMINI_CODE_ASSIST_BASE_URL,
  GEMINI_SIGN_IN_REQUIRED,
  GEMINI_TIER_MIGRATED,
  geminiWindowsFromAntigravity,
  inspectAuth,
  normalizeCodeAssistQuota,
  type GeminiRuntime,
} from "../../src/providers/gemini.js";
import type {
  ProviderOptions,
  ProviderQuota,
  QuotaWindow,
} from "../../src/types.js";

const OPTIONS: ProviderOptions = {
  allowKeychainPrompt: false,
  refreshCredentials: false,
};
const STORED_TOKEN = "synthetic-gemini-access-218";
const ROTATED_TOKEN = "synthetic-gemini-access-rotated-907";
const LOAD_URL = `${GEMINI_CODE_ASSIST_BASE_URL}:loadCodeAssist`;
const QUOTA_URL = `${GEMINI_CODE_ASSIST_BASE_URL}:retrieveUserQuota`;
const RESET = new Date(Date.now() + 3_600_000).toISOString();

const QUOTA_PAYLOAD = {
  buckets: [
    {
      modelId: "gemini-2.5-pro",
      remainingFraction: 0.75,
      resetTime: RESET,
      tokenType: "REQUESTS",
    },
    {
      modelId: "gemini-2.5-flash",
      remainingFraction: 0.5,
      resetTime: RESET,
      tokenType: "REQUESTS",
    },
  ],
};

const MIGRATED_LOAD = {
  allowedTiers: [{ id: "standard-tier" }],
  ineligibleTiers: [{ tierId: "free-tier", reasonCode: "UNSUPPORTED_CLIENT" }],
};

const originalPath = process.env.PATH;
const originalGeminiHome = process.env.GEMINI_CLI_HOME;
const originalXdgCacheHome = process.env.XDG_CACHE_HOME;
let tempDir: string;

beforeEach(() => {
  tempDir = realpathSync(mkdtempSync(join(tmpdir(), "quota-axi-gemini-")));
  process.env.GEMINI_CLI_HOME = join(tempDir, "home");
  process.env.XDG_CACHE_HOME = join(tempDir, "cache");
  process.env.PATH = join(tempDir, "empty-bin");
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.GOOGLE_CLOUD_PROJECT;
  process.env.PATH = originalPath;
  restoreEnv("GEMINI_CLI_HOME", originalGeminiHome);
  restoreEnv("XDG_CACHE_HOME", originalXdgCacheHome);
  rmSync(tempDir, { recursive: true, force: true });
});

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

function configDir(): string {
  return join(process.env.GEMINI_CLI_HOME!, ".gemini");
}

function writeCreds(creds: Record<string, unknown>): void {
  mkdirSync(configDir(), { recursive: true });
  writeFileSync(join(configDir(), "oauth_creds.json"), JSON.stringify(creds));
}

function writeLiveCreds(email: string | null = "dev@example.test"): void {
  writeCreds({
    access_token: STORED_TOKEN,
    expiry_date: Date.now() + 3_600_000,
  });
  if (email === null) return;
  writeFileSync(
    join(configDir(), "google_accounts.json"),
    JSON.stringify({ active: email, old: [] }),
  );
}

function writeGoogleAccounts(accounts: Record<string, unknown>): void {
  writeFileSync(
    join(configDir(), "google_accounts.json"),
    JSON.stringify(accounts),
  );
}

function writeExpiredCreds(refreshable = true): void {
  writeCreds({
    access_token: STORED_TOKEN,
    expiry_date: Date.now() - 60_000,
    // Opaque presence marker; only the field's presence is observable.
    ...(refreshable ? { refresh_token: "synthetic-refresh-presence" } : {}),
  });
}

type Route = (url: string, init: RequestInit) => Response;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(route: Route) {
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) =>
    route(String(input), init ?? {}),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** Code Assist answering for a configured project, keyed by bearer. */
function codeAssistFor(token: string): Route {
  return (url, init) => {
    const auth = new Headers(init.headers).get("authorization");
    if (auth !== `Bearer ${token}`) return json(401, {});
    if (url === LOAD_URL) {
      return json(200, {
        cloudaicompanionProject: "synthetic-project",
        currentTier: { id: "standard-tier", name: "Gemini Code Assist" },
      });
    }
    if (url === QUOTA_URL) return json(200, QUOTA_PAYLOAD);
    return json(404, {});
  };
}

function noAntigravity(): GeminiRuntime {
  return {
    fetchAntigravityQuota: vi.fn(async () => {
      throw new Error("Antigravity must not be read");
    }),
  };
}

function antigravityReading(
  overrides: Partial<ProviderQuota> = {},
): GeminiRuntime {
  const windows: QuotaWindow[] = [
    {
      id: "gemini_5h",
      label: "Gemini 5-hour",
      kind: "session",
      percentUsed: 20,
      percentRemaining: 80,
      resetsAt: RESET,
      windowSeconds: 18_000,
    },
    {
      id: "gemini_weekly",
      label: "Gemini weekly",
      kind: "weekly",
      percentUsed: 40,
      percentRemaining: 60,
      resetsAt: new Date(Date.now() + 3 * 24 * 60 * 60_000).toISOString(),
      windowSeconds: 604_800,
    },
    {
      id: "claude_gpt_5h",
      label: "Claude/GPT 5-hour",
      kind: "session",
      percentUsed: 0,
      percentRemaining: 100,
      resetsAt: RESET,
      windowSeconds: 18_000,
    },
  ];
  return {
    fetchAntigravityQuota: vi.fn(async () => ({
      provider: "agy" as const,
      label: "Antigravity",
      source: "cli-rpc" as const,
      plan: "Google AI Pro",
      // The loopback read names its account; Google emails are case-insensitive.
      account: { email: "Dev@Example.test" },
      windows,
      state: {
        status: "fresh" as const,
        stale: false,
        refreshedAt: "2026-10-27T12:00:00.000Z",
        sourcesTried: ["cli", "loopback"],
      },
      ...overrides,
    })),
  };
}

describe("normalizeCodeAssistQuota", () => {
  it("reports one model window per bucket without inventing a cycle", () => {
    expect(normalizeCodeAssistQuota(QUOTA_PAYLOAD)).toEqual([
      {
        id: "model:gemini-2.5-pro",
        label: "gemini-2.5-pro",
        kind: "model",
        percentUsed: 25,
        percentRemaining: 75,
        resetsAt: RESET,
      },
      {
        id: "model:gemini-2.5-flash",
        label: "gemini-2.5-flash",
        kind: "model",
        percentUsed: 50,
        percentRemaining: 50,
        resetsAt: RESET,
      },
    ]);
  });

  it("keeps the most-used bucket when a model is reported twice", () => {
    const windows = normalizeCodeAssistQuota({
      buckets: [
        { modelId: "gemini-2.5-pro", remainingFraction: 0.9 },
        { modelId: "gemini-2.5-pro", remainingFraction: 0.3 },
        { modelId: "gemini-2.5-pro", remainingFraction: 0.6 },
      ],
    });
    expect(windows).toHaveLength(1);
    expect(windows[0]!.percentRemaining).toBe(30);
  });

  it("drops buckets without a model or a remaining fraction", () => {
    expect(
      normalizeCodeAssistQuota({
        buckets: [
          { modelId: "gemini-2.5-pro" },
          { remainingFraction: 0.5 },
          "not a bucket",
        ],
      }),
    ).toEqual([]);
    expect(normalizeCodeAssistQuota({})).toEqual([]);
  });
});

describe("geminiWindowsFromAntigravity", () => {
  it("keeps only Gemini windows and renames the shared group", () => {
    const windows = geminiWindowsFromAntigravity([
      { id: "gemini_5h", label: "5h", kind: "session" },
      { id: "gemini_weekly", label: "week", kind: "weekly" },
      { id: "gemini_argon_weekly", label: "argon", kind: "weekly" },
      { id: "claude_gpt_weekly", label: "claude", kind: "weekly" },
      { id: "model:gemini-3-pro", label: "pro", kind: "model" },
      { id: "model:claude-sonnet", label: "sonnet", kind: "model" },
    ]);
    expect(windows.map(({ id }) => id)).toEqual([
      "five_hour",
      "weekly",
      "gemini_argon_weekly",
      "antigravity_model:gemini-3-pro",
    ]);
  });
});

describe("gemini fetchQuota", () => {
  it("reports Code Assist model buckets from the stored session", async () => {
    writeLiveCreds();
    const fetchMock = stubFetch(codeAssistFor(STORED_TOKEN));
    const runtime = noAntigravity();

    const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("fresh");
    expect(result.source).toBe("oauth");
    expect(result.plan).toBe("Gemini Code Assist");
    expect(result.account).toEqual({ email: "dev@example.test" });
    expect(result.windows.map(({ id }) => id)).toEqual([
      "model:gemini-2.5-pro",
      "model:gemini-2.5-flash",
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const quotaBody = JSON.parse(
      String(fetchMock.mock.calls[1]![1]!.body),
    ) as unknown;
    expect(quotaBody).toEqual({ project: "synthetic-project" });
    expect(runtime.fetchAntigravityQuota).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(STORED_TOKEN);

    const interpreted = withQuotaSemantics(result, "2026-10-27T12:00:00.000Z");
    expect(interpreted.quotaSemantics?.status).toBe("known");
    expect(
      interpreted.quotaSemantics?.effectiveAvailability.map((scope) => [
        scope.scope,
        scope.effectivePercentRemaining,
      ]),
    ).toEqual([
      ["model:gemini-2.5-pro", 75],
      ["model:gemini-2.5-flash", 50],
    ]);
  });

  it("sends a configured GOOGLE_CLOUD_PROJECT to loadCodeAssist", async () => {
    writeLiveCreds();
    process.env.GOOGLE_CLOUD_PROJECT = "configured-project";
    const fetchMock = stubFetch((url) =>
      url === LOAD_URL ? json(200, {}) : json(200, QUOTA_PAYLOAD),
    );

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("fresh");
    const loadBody = JSON.parse(
      String(fetchMock.mock.calls[0]![1]!.body),
    ) as Record<string, unknown>;
    expect(loadBody.cloudaicompanionProject).toBe("configured-project");
    const quotaBody = JSON.parse(
      String(fetchMock.mock.calls[1]![1]!.body),
    ) as unknown;
    expect(quotaBody).toEqual({ project: "configured-project" });
  });

  it("reads a tier moved to Antigravity from a fresh Antigravity reading", async () => {
    writeLiveCreds();
    stubFetch((url) =>
      url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
    );
    const runtime = antigravityReading();

    const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

    expect(runtime.fetchAntigravityQuota).toHaveBeenCalledOnce();
    expect(result.state.status).toBe("fresh");
    expect(result.source).toBe("cli-rpc");
    expect(result.plan).toBe("Google AI Pro");
    expect(result.account).toEqual({ email: "dev@example.test" });
    expect(result.windows.map(({ id }) => id)).toEqual(["five_hour", "weekly"]);
    expect(
      result.attempts?.map(({ source, status }) => [source, status]),
    ).toEqual([
      ["oauth-file", "success"],
      ["antigravity", "success"],
    ]);

    const interpreted = withQuotaSemantics(result, "2026-10-27T12:00:00.000Z");
    expect(interpreted.quotaSemantics?.status).toBe("known");
    expect(interpreted.quotaSemantics?.effectiveAvailability).toMatchObject([
      { scope: "gemini", effectivePercentRemaining: 60 },
    ]);
  });

  it("leaves an Antigravity Argon bucket unresolved", () => {
    const interpreted = withQuotaSemantics(
      {
        provider: "gemini",
        label: "Gemini",
        source: "cli",
        windows: [
          {
            id: "five_hour",
            label: "5h",
            kind: "session",
            percentRemaining: 90,
            percentUsed: 10,
          },
          {
            id: "gemini_argon_weekly",
            label: "argon",
            kind: "weekly",
            percentRemaining: 50,
            percentUsed: 50,
          },
        ],
        state: { status: "fresh", stale: false },
      },
      "2026-10-27T12:00:00.000Z",
    );
    expect(interpreted.quotaSemantics?.status).toBe("partial");
    expect(interpreted.quotaSemantics?.unresolvedWindowIds).toEqual([
      "gemini_argon_weekly",
    ]);
  });

  it("never reports another account's Antigravity reading as Gemini quota", async () => {
    writeLiveCreds();
    stubFetch((url) =>
      url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
    );
    const runtime = antigravityReading({
      account: { email: "someone-else@example.test" },
    });

    const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("unavailable");
    expect(result.state.error).toBe(GEMINI_ANTIGRAVITY_ACCOUNT_MISMATCH);
    expect(result.windows).toEqual([]);
    expect(result.attempts?.at(-1)).toMatchObject({
      source: "antigravity",
      status: "failed",
      error: "antigravity_account_mismatch",
    });
    expect(JSON.stringify(result)).not.toContain("someone-else");
  });

  it.each([
    ["Antigravity names no account", "dev@example.test", undefined],
    ["the Gemini CLI recorded no account", null, { email: "dev@example.test" }],
  ] as const)(
    "reports a migrated tier unavailable when %s",
    async (_case, geminiEmail, antigravityAccount) => {
      writeLiveCreds(geminiEmail);
      stubFetch((url) =>
        url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
      );
      const runtime = antigravityReading({ account: antigravityAccount });

      const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

      expect(result.state.status).toBe("unavailable");
      expect(result.state.error).toBe(GEMINI_ANTIGRAVITY_ACCOUNT_UNVERIFIED);
      expect(result.windows).toEqual([]);
      expect(result.attempts?.at(-1)).toMatchObject({
        source: "antigravity",
        status: "failed",
        error: "antigravity_account_unverified",
      });
    },
  );

  it.each([
    [
      "Antigravity switched to another account",
      { account: { email: "someone-else@example.test" } },
      GEMINI_ANTIGRAVITY_ACCOUNT_MISMATCH,
      "antigravity_account_mismatch",
    ],
    [
      "Antigravity's reading names no account",
      { source: "cli" as const, account: undefined },
      GEMINI_ANTIGRAVITY_ACCOUNT_UNVERIFIED,
      "antigravity_account_unverified",
    ],
    [
      "Antigravity's reading carries no Gemini windows",
      { windows: [] },
      GEMINI_TIER_MIGRATED,
      "antigravity_no_gemini_windows",
    ],
  ] as const)(
    "neither serves nor retires this login's cached reading when %s",
    async (_case, overrides, message, cause) => {
      writeLiveCreds();
      stubFetch((url) =>
        url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
      );
      const matched =
        await createGeminiAdapter(antigravityReading()).fetchQuota(OPTIONS);
      writeCachedProviders([matched]);
      expect(readCachedProvider("gemini")?.windows).toHaveLength(2);

      const result = await createGeminiAdapter(
        antigravityReading(overrides),
      ).fetchQuota(OPTIONS);

      expect(result.state.status).toBe("unavailable");
      expect(result.state.stale).toBe(false);
      expect(result.source).toBe("unavailable");
      expect(result.state.error).toBe(message);
      expect(result.windows).toEqual([]);
      expect(result.attempts?.at(-1)).toMatchObject({
        source: "antigravity",
        status: "failed",
        error: cause,
      });
      expect(readCachedProvider("gemini")?.windows).toHaveLength(2);
    },
  );

  it("keeps Antigravity's fallback model-config windows unresolved", async () => {
    writeLiveCreds();
    stubFetch((url) =>
      url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
    );
    // What `agy` reports when its quota summary fails: model-config windows
    // only, which its own interpretation leaves unresolved.
    const runtime = antigravityReading({
      source: "cli-rpc",
      windows: [
        {
          id: "model:gemini-3-pro",
          label: "Gemini 3 Pro",
          kind: "model",
          percentUsed: 10,
          percentRemaining: 90,
          resetsAt: RESET,
        },
        {
          id: "model:claude-sonnet",
          label: "Claude Sonnet",
          kind: "model",
          percentUsed: 0,
          percentRemaining: 100,
          resetsAt: RESET,
        },
      ],
    });

    const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("fresh");
    expect(result.windows.map(({ id }) => id)).toEqual([
      "antigravity_model:gemini-3-pro",
    ]);
    const interpreted = withQuotaSemantics(result, "2026-10-27T12:00:00.000Z");
    expect(interpreted.quotaSemantics).toMatchObject({
      status: "unknown",
      effectiveAvailability: [],
      unresolvedWindowIds: ["antigravity_model:gemini-3-pro"],
    });
  });

  it("does not serve an Antigravity-read reading through --max-age", async () => {
    const now = Date.now();
    writeLiveCreds();
    const paths = [join(configDir(), "oauth_creds.json")];
    const inputs = { paths, digest: inputsDigest(paths) };
    stubFetch((url) =>
      url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
    );
    const migrated =
      await createGeminiAdapter(antigravityReading()).fetchQuota(OPTIONS);
    migrated.state.refreshedAt = new Date(now - 1_000).toISOString();
    stampReadingInputs(migrated, inputs);
    writeCachedProviders([migrated], migrated.state.refreshedAt);

    // Cached for stale fallback, but never reusable as fresh: no traced file
    // changes when Antigravity is switched or signed out.
    expect(readCachedProvider("gemini")).toBeDefined();
    expect(readReusableProviders("gemini", 90, now)).toBeUndefined();

    stubFetch(codeAssistFor(STORED_TOKEN));
    const direct =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);
    direct.state.refreshedAt = new Date(now - 1_000).toISOString();
    stampReadingInputs(direct, inputs);
    writeCachedProviders([direct], direct.state.refreshedAt);

    expect(readReusableProviders("gemini", 90, now)).toHaveLength(1);
  });

  it("never serves a stale Antigravity reading as Gemini quota", async () => {
    writeLiveCreds();
    stubFetch((url) =>
      url === LOAD_URL ? json(200, MIGRATED_LOAD) : json(404, {}),
    );
    const runtime = antigravityReading({
      source: "cache",
      state: {
        status: "stale",
        stale: true,
        error: "Antigravity/agy is not running",
        sourcesTried: ["cli", "loopback", "cache"],
      },
    });

    const result = await createGeminiAdapter(runtime).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("unavailable");
    expect(result.state.error).toBe(GEMINI_TIER_MIGRATED);
    expect(result.windows).toEqual([]);
    expect(result.attempts?.at(-1)).toMatchObject({
      source: "antigravity",
      status: "failed",
      error: "Antigravity/agy is not running",
    });
  });

  it("reports a missing store as not set up without a request", async () => {
    const fetchMock = stubFetch(() => json(500, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.state.status).toBe("unavailable");
    expect(result.attempts).toEqual([
      { source: "oauth-file", status: "skipped", error: "credentials_missing" },
    ]);
  });

  it("reports a malformed store as an operational failure, not a sign-out", async () => {
    mkdirSync(configDir(), { recursive: true });
    writeFileSync(join(configDir(), "oauth_creds.json"), "{not json");
    const fetchMock = stubFetch(() => json(500, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.state.status).toBe("error");
    expect(result.attempts?.[0]).toMatchObject({
      source: "oauth-file",
      status: "failed",
      error: "json_parse_error",
      credentialPresent: true,
    });
  });

  it("treats a rejected stored-valid session as signed out and retires the cache", async () => {
    writeLiveCreds();
    stubFetch(codeAssistFor(STORED_TOKEN));
    writeCachedProviders([
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS),
    ]);
    expect(readCachedProvider("gemini")).toBeDefined();
    stubFetch(() => json(401, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("auth_required");
    expect(result.state.authStatus).toBe("unusable");
    expect(result.state.error).toBe(GEMINI_SIGN_IN_REQUIRED);
    expect(readCachedProvider("gemini")).toBeUndefined();
  });

  it("does not read a 403 as a sign-out", async () => {
    writeLiveCreds();
    stubFetch(() => json(403, { error: { message: "denied" } }));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("error");
    expect(result.state.authStatus).toBeUndefined();
  });

  it("serves the cached reading as stale on a transient failure", async () => {
    writeLiveCreds();
    stubFetch(codeAssistFor(STORED_TOKEN));
    writeCachedProviders([
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS),
    ]);
    stubFetch(() => json(503, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("stale");
    expect(result.source).toBe("cache");
    expect(result.state.error).toBe("Gemini quota endpoint returned HTTP 503");
    expect(result.windows.map(({ id }) => id)).toEqual([
      "model:gemini-2.5-pro",
      "model:gemini-2.5-flash",
    ]);
  });

  it.each([
    ["another signed-in account", () => writeLiveCreds("other@example.test")],
    [
      "another Gemini CLI home",
      () => {
        process.env.GEMINI_CLI_HOME = join(tempDir, "second-home");
        writeLiveCreds();
      },
    ],
    [
      "another configured project",
      () => {
        process.env.GOOGLE_CLOUD_PROJECT = "another-project";
      },
    ],
    ["no recorded account", () => writeGoogleAccounts({ old: [] })],
  ] as const)(
    "does not serve one login's cached reading as stale for %s",
    async (_case, switchLogin) => {
      writeLiveCreds();
      stubFetch(codeAssistFor(STORED_TOKEN));
      writeCachedProviders([
        await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS),
      ]);
      switchLogin();
      stubFetch(() => json(503, {}));

      const result =
        await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

      expect(result.state.status).toBe("error");
      expect(result.source).toBe("unavailable");
      expect(result.windows).toEqual([]);
    },
  );

  it("leaves another login's cached reading alone when this one is signed out", async () => {
    writeLiveCreds();
    stubFetch(codeAssistFor(STORED_TOKEN));
    writeCachedProviders([
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS),
    ]);
    writeLiveCreds("other@example.test");
    stubFetch(() => json(401, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("auth_required");
    expect(readCachedProvider("gemini")).toBeDefined();
  });

  it("does not cache a reading for a sign-in with no recorded account", async () => {
    writeLiveCreds(null);
    stubFetch(codeAssistFor(STORED_TOKEN));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);
    writeCachedProviders([result]);

    expect(result.state.status).toBe("fresh");
    expect(result.account).toBeUndefined();
    expect(readCachedProvider("gemini")).toBeUndefined();
  });

  it("reports a rejected expired refreshable session as soft expiry when refresh is off", async () => {
    writeExpiredCreds();
    const binDir = writeFakeGemini();
    stubFetch(() => json(401, {}));

    const result =
      await createGeminiAdapter(noAntigravity()).fetchQuota(OPTIONS);

    expect(result.state.status).toBe("unavailable");
    expect(result.state.authStatus).toBe("expired_refreshable");
    expect(result.state.reason).toBe("credentials_expired");
    expect(result.state.error).toBe(GEMINI_ACCESS_TOKEN_EXPIRED);
    expect(existsSync(join(binDir, "invocations"))).toBe(false);
  });

  it("probes a stored-expired session before delegating", async () => {
    writeExpiredCreds();
    const binDir = writeFakeGemini();
    stubFetch(codeAssistFor(STORED_TOKEN));

    const result = await createGeminiAdapter(noAntigravity()).fetchQuota({
      ...OPTIONS,
      refreshCredentials: true,
    });

    expect(result.state.status).toBe("fresh");
    expect(existsSync(join(binDir, "invocations"))).toBe(false);
  });

  it.skipIf(process.platform === "win32")(
    "delegates a rejected expired session to the Gemini CLI and retries once",
    async () => {
      writeExpiredCreds();
      const binDir = writeFakeGemini(ROTATED_TOKEN);
      const fetchMock = stubFetch(codeAssistFor(ROTATED_TOKEN));

      const result = await createGeminiAdapter(noAntigravity()).fetchQuota({
        ...OPTIONS,
        refreshCredentials: true,
      });

      expect(result.state.status).toBe("fresh");
      expect(
        result.attempts?.map(({ source, status }) => [source, status]),
      ).toEqual([
        ["oauth-file", "failed"],
        ["gemini-cli-refresh", "success"],
        ["oauth-file", "success"],
      ]);
      expect(readFileSync(join(binDir, "invocations"), "utf8")).toBe(
        "--skip-trust --list-extensions\n",
      );
      // The delegate runs in the Gemini configuration directory, not in
      // whatever project quota-axi was started from.
      expect(readFileSync(join(binDir, "cwd"), "utf8").trim()).toBe(
        configDir(),
      );
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(JSON.stringify(result)).not.toContain(ROTATED_TOKEN);
    },
  );

  it.skipIf(process.platform === "win32")(
    "keeps soft expiry when the delegate leaves the store unchanged",
    async () => {
      writeExpiredCreds();
      writeFakeGemini();
      const fetchMock = stubFetch(() => json(401, {}));

      const result = await createGeminiAdapter(noAntigravity()).fetchQuota({
        ...OPTIONS,
        refreshCredentials: true,
      });

      expect(fetchMock).toHaveBeenCalledOnce();
      expect(result.state.authStatus).toBe("expired_refreshable");
      expect(result.attempts?.map(({ source }) => source)).toEqual([
        "oauth-file",
        "gemini-cli-refresh",
      ]);
    },
  );

  it("never delegates for a session without a refresh token", async () => {
    writeExpiredCreds(false);
    const binDir = writeFakeGemini();
    stubFetch(() => json(401, {}));

    const result = await createGeminiAdapter(noAntigravity()).fetchQuota({
      ...OPTIONS,
      refreshCredentials: true,
    });

    expect(result.state.status).toBe("auth_required");
    expect(existsSync(join(binDir, "invocations"))).toBe(false);
  });
});

describe("gemini inspectAuth", () => {
  it("reports store presence and expiry without a request", async () => {
    const fetchMock = stubFetch(() => json(500, {}));
    expect((await inspectAuth(OPTIONS)).sources[0]).toMatchObject({
      source: "oauth-file",
      status: "missing",
    });
    writeExpiredCreds();
    expect((await inspectAuth(OPTIONS)).sources[0]).toMatchObject({
      status: "expired",
      credentialPresent: true,
    });
    writeLiveCreds();
    expect((await inspectAuth(OPTIONS)).sources[0]).toMatchObject({
      status: "available",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/**
 * A stand-in `gemini` that records its argv and working directory and, when
 * given a token, rewrites the store the way the real CLI's refresh would. Only
 * shell builtins: the delegate runs with the PATH quota-axi hands it.
 */
function writeFakeGemini(rotateTo?: string): string {
  const binDir = join(tempDir, "bin");
  mkdirSync(binDir, { recursive: true });
  const store = join(configDir(), "oauth_creds.json");
  const rewrite = rotateTo
    ? `echo '${JSON.stringify({
        access_token: rotateTo,
        expiry_date: Date.now() + 3_600_000,
        refresh_token: "synthetic-refresh-presence",
      })}' > ${JSON.stringify(store)}`
    : "";
  writeFileSync(
    join(binDir, "gemini"),
    [
      "#!/bin/sh",
      `echo "$@" >> ${JSON.stringify(join(binDir, "invocations"))}`,
      `pwd > ${JSON.stringify(join(binDir, "cwd"))}`,
      rewrite,
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(join(binDir, "gemini"), 0o755);
  process.env.PATH = binDir;
  return binDir;
}
