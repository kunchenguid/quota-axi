import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderQuota } from "../src/types.js";

/**
 * Opt-in mapped Keychain tokens (`QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS`) and the
 * per-lane vendor back-off, exercised through the public commands against
 * synthetic profile directories, a mocked `security` boundary, a mocked native
 * Claude client, and a stubbed vendor. No real Keychain, profile, Claude
 * binary, or network is touched.
 */

let home: string;
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
const now = "2026-09-15T10:00:00.000Z";
const KEYCHAIN = "/fixture/login.keychain-db";
const SCOPE_DENIAL = JSON.stringify({
  type: "error",
  error: {
    type: "permission_error",
    message: "OAuth token does not meet scope requirement user:profile",
  },
});

/** Mapped items, keyed `<service>/<account>`, and Claude's own profile items. */
let tokenItems: Map<string, string>;
let profileItems: Map<string, string>;
let security: ReturnType<typeof vi.fn>;
let fetchClaudeNativeQuota: ReturnType<typeof vi.fn>;
/** Bearers the usage endpoint currently answers 429, with their Retry-After. */
let rateLimited: Map<string, string | undefined>;

beforeEach(() => {
  vi.resetModules();
  home = mkdtempSync(join(tmpdir(), "quota-claude-keychain-tokens-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("USER", "fixture-user");
  vi.stubEnv("XDG_CACHE_HOME", join(home, "cache"));
  vi.stubEnv("CLAUDE_CONFIG_DIR", undefined);
  vi.stubEnv("CLAUDE_SECURESTORAGE_CONFIG_DIR", undefined);
  vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", undefined);
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);
  vi.stubEnv("ANTHROPIC_AUTH_TOKEN", undefined);
  vi.stubEnv("QUOTA_AXI_CLAUDE_PROFILES", undefined);
  vi.stubEnv("QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS", undefined);
  Object.defineProperty(process, "platform", {
    value: "darwin",
    configurable: true,
  });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  tokenItems = new Map();
  profileItems = new Map();
  rateLimited = new Map();
  security = vi.fn(async (command: string, args: string[]) => {
    expect(command).toBe("security");
    if (args[0] === "list-keychains") return `    "${KEYCHAIN}"\n`;
    // One unrelated item makes the listing complete, so a profile with no
    // Claude item of its own is established as absent rather than unreadable
    if (args[0] === "dump-keychain")
      return ["fixture-unrelated-item", ...profileItems.keys()]
        .map(
          (service) =>
            `keychain: "${KEYCHAIN}"\nclass: "genp"\nattributes:\n    "acct"<blob>="fixture-user"\n    "svce"<blob>="${service}"\n`,
        )
        .join("");
    expect(args[0]).toBe("find-generic-password");
    const service = args[args.indexOf("-s") + 1];
    const account = args[args.indexOf("-a") + 1];
    const mapped = tokenItems.get(`${service}/${account}`);
    if (mapped !== undefined) return args.includes("-w") ? `${mapped}\n` : "";
    if (account === "fixture-user" && profileItems.has(service))
      return args.includes("-w")
        ? JSON.stringify({
            claudeAiOauth: { accessToken: profileItems.get(service) },
          })
        : "present";
    throw Object.assign(new Error("not found"), { code: 44 });
  });
  vi.doMock("../src/lib/process.js", () => ({ execFileText: security }));
  vi.doMock("../src/lib/running-processes.js", () => ({
    listRunningCommandLines: vi.fn(async () => ({
      status: "listed" as const,
      processes: [],
    })),
  }));
  fetchClaudeNativeQuota = vi.fn(async () => {
    throw new Error("unexpected native inference");
  });
  vi.doMock("../src/providers/claude-native-quota.js", () => ({
    fetchClaudeNativeQuota,
  }));
  vi.stubGlobal("fetch", vi.fn(vendor));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/lib/process.js");
  vi.doUnmock("../src/lib/running-processes.js");
  vi.doUnmock("../src/providers/claude-native-quota.js");
  vi.useRealTimers();
  Object.defineProperty(process, "platform", platform);
  process.exitCode = undefined;
  rmSync(home, { recursive: true, force: true });
});

/** The synthetic usage and profile endpoints, keyed by bearer. */
async function vendor(url: string, init: RequestInit): Promise<Response> {
  const token = new Headers(init.headers)
    .get("authorization")!
    .replace("Bearer ", "");
  if (token.includes("rejected")) return new Response("", { status: 401 });
  if (url.endsWith("/profile"))
    return new Response(
      JSON.stringify({
        // Bearers that share the text before a dot hold one subscription
        account: {
          uuid: `account-${token.split(".")[0]}`,
          email: "private@example.invalid",
        },
        organization: { uuid: `organization-${token.split(".")[0]}` },
      }),
    );
  if (rateLimited.has(token)) {
    const retryAfter = rateLimited.get(token);
    return new Response("", {
      status: 429,
      headers: retryAfter ? { "retry-after": retryAfter } : {},
    });
  }
  if (token.includes("forbidden")) return new Response("", { status: 403 });
  if (token.includes("inference-only"))
    return new Response(SCOPE_DENIAL, { status: 403 });
  return new Response(
    JSON.stringify({
      five_hour: { utilization: 25, resets_at: "2026-09-15T12:00:00Z" },
    }),
  );
}

function profileDir(name: string, accessToken?: string): string {
  const dir = join(home, name);
  mkdirSync(dir, { recursive: true });
  if (accessToken !== undefined)
    writeFileSync(
      join(dir, ".credentials.json"),
      JSON.stringify({ claudeAiOauth: { accessToken } }),
    );
  return dir;
}

/** A stored login whose access token is blank: present, but unusable. */
function endedLogin(name: string): string {
  const dir = profileDir(name);
  writeFileSync(
    join(dir, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "", refreshToken: "x" } }),
  );
  return dir;
}

function listProfiles(...dirs: string[]): void {
  vi.stubEnv("QUOTA_AXI_CLAUDE_PROFILES", dirs.join(delimiter));
}

function mapTokens(...entries: [dir: string, item: string][]): void {
  vi.stubEnv(
    "QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS",
    entries.map(([dir, item]) => `${dir}=${item}`).join(delimiter),
  );
}

async function grant(item: string): Promise<void> {
  const [service, account] = item.split("/");
  const { claudeTokenKeychainAccessMarkerPath } =
    await import("../src/lib/fs.js");
  const marker = claudeTokenKeychainAccessMarkerPath(service, account);
  mkdirSync(join(marker, ".."), { recursive: true });
  writeFileSync(marker, "granted\n");
}

async function command(args: string[] = []): Promise<string> {
  const { quotaCommand } = await import("../src/commands.js");
  return quotaCommand(
    ["--provider", "claude", "--no-credential-refresh", ...args],
    undefined,
  );
}

async function read(args: string[] = []): Promise<ProviderQuota[]> {
  return JSON.parse(await command(["--full", "--json", ...args])).providers;
}

function lane(providers: ProviderQuota[], dir: string): ProviderQuota {
  const found = providers.find(
    (provider) => provider.accountLocator?.path === dir,
  );
  expect(found).toBeDefined();
  return found!;
}

function usageBearers(): string[] {
  return (vi.mocked(fetch).mock.calls as unknown as [string, RequestInit][])
    .filter(([url]) => url.endsWith("/usage"))
    .map(([, init]) =>
      new Headers(init.headers).get("authorization")!.replace("Bearer ", ""),
    );
}

function valueReads(): string[] {
  return (security.mock.calls as [string, string[]][])
    .filter(([, args]) => args.includes("-w"))
    .map(([, args]) => args[args.indexOf("-s") + 1]);
}

function nativeSuccess() {
  return {
    kind: "success" as const,
    refreshedAt: new Date().toISOString(),
    windows: [
      {
        id: "five_hour",
        label: "session",
        kind: "session" as const,
        percentUsed: 4,
        percentRemaining: 96,
        resetsAt: "2026-09-15T14:00:00.000Z",
        windowSeconds: 18_000,
      },
      {
        id: "seven_day",
        label: "week",
        kind: "weekly" as const,
        percentUsed: 2,
        percentRemaining: 98,
        resetsAt: "2026-09-20T10:00:00.000Z",
        windowSeconds: 604_800,
      },
    ],
  };
}

/** Every file quota-axi wrote under its cache directory, as one string. */
function writtenState(): string {
  const root = join(home, "cache");
  const walk = (dir: string): string[] =>
    existsSync(dir)
      ? readdirSync(dir).flatMap((name) => {
          const path = join(dir, name);
          return statSync(path).isDirectory()
            ? walk(path)
            : [`${path}\n${readFileSync(path, "utf8")}`];
        })
      : [];
  return walk(root).join("\n");
}

describe("QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS grammar", () => {
  it("maps nothing when unset, blank, or only delimiters", async () => {
    const { claudeKeychainTokenSources } =
      await import("../src/lib/claude-profile.js");
    for (const value of [undefined, "", "   ", delimiter])
      expect(
        claudeKeychainTokenSources({
          QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS: value,
        }),
      ).toBeUndefined();
  });

  it("maps each absolute directory to one named item", async () => {
    const { claudeKeychainTokenSources } =
      await import("../src/lib/claude-profile.js");
    const parsed = claudeKeychainTokenSources({
      QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS: [
        "/home/me/.claude-work=my-tokens/work",
        "/home/me/a=b/.claude-team=My Tokens/me@example.invalid",
      ].join(delimiter),
    });
    expect(parsed?.invalid).toEqual([]);
    expect([...parsed!.sources]).toEqual([
      ["/home/me/.claude-work", { service: "my-tokens", account: "work" }],
      [
        "/home/me/a=b/.claude-team",
        { service: "My Tokens", account: "me@example.invalid" },
      ],
    ]);
  });

  it("reports the position of every entry that does not parse", async () => {
    const { claudeKeychainTokenSources } =
      await import("../src/lib/claude-profile.js");
    const parsed = claudeKeychainTokenSources({
      QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS: [
        "/ok=svc/acct",
        "relative=svc/acct",
        "/no-item",
        "/no-account=svc",
        "/too-many=svc/acct/extra",
        "/ok=other/item",
        "/blank-service=/acct",
      ].join(delimiter),
    });
    expect([...parsed!.sources.keys()]).toEqual(["/ok"]);
    expect(parsed!.invalid).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("fails the read without echoing a malformed entry", async () => {
    const dir = profileDir(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", dir);
    vi.stubEnv(
      "QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS",
      `${dir}=synthetic-pasted-secret`,
    );
    const failure = await command(["--json"]).catch((error: Error) => error);
    expect(failure).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(String((failure as Error).message)).toContain(
      "QUOTA_AXI_CLAUDE_KEYCHAIN_TOKENS entry 1",
    );
    expect(JSON.stringify(failure)).not.toContain("synthetic-pasted-secret");
    expect((failure as Error).message).not.toContain("synthetic-pasted-secret");
    expect(security).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("a profile without a mapping is unchanged", () => {
  it("reads no Keychain token item for a directory the map does not name", async () => {
    const work = profileDir(".claude-work", "synthetic-work");
    const other = profileDir(".claude-other");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    const baseline = await command(["--full", "--json"]);
    rmSync(join(home, "cache"), { recursive: true, force: true });
    tokenItems.set("fixture-tokens/other", "synthetic-inference-only-other");
    mapTokens([other, "fixture-tokens/other"]);
    expect(await command(["--full", "--json"])).toBe(baseline);
    expect(JSON.stringify(security.mock.calls)).not.toContain("fixture-tokens");
    expect(existsSync(join(home, "cache", "quota-axi", "locks"))).toBe(true);
    expect(writtenState()).not.toContain("claude-vendor-backoff");
  });

  it("never consults the mapped item while the profile's own login answers", async () => {
    const work = profileDir(".claude-work", "synthetic-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    const [report] = await read(["--allow-claude-inference"]);
    expect(report.state.status).toBe("fresh");
    expect(report.source).toBe("oauth");
    expect(usageBearers()).toEqual(["synthetic-work"]);
    expect(JSON.stringify(security.mock.calls)).not.toContain("fixture-tokens");
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();
  });
});

describe("a mapped Keychain token is the lane's fallback credential", () => {
  it("checks presence only and asks for the grant until one is given", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);

    const [report] = await read();
    expect(valueReads()).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    expect(report.state).toMatchObject({
      status: "auth_required",
      error: "keychain_prompt_required",
      reason: "keychain_access_required",
      remedyCommand: "quota-axi --allow-keychain-prompt",
    });
    expect(report.attempts).toContainEqual({
      source: "token-keychain",
      status: "skipped",
      error: "keychain_prompt_required",
      credentialPresent: true,
    });
  });

  it("reads the mapped item only after --allow-keychain-prompt, then under its marker", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);

    const [prompted] = await read(["--allow-keychain-prompt"]);
    expect(valueReads()).toContain("fixture-tokens");
    expect(usageBearers()).toEqual(["synthetic-inference-only-work"]);
    expect(prompted.state).toMatchObject({
      status: "unavailable",
      error: "claude_env_usage_scope_unavailable",
      authStatus: "usable",
      reason: "inference_opt_in_required",
      remedyCommand: "quota-axi --provider claude --allow-claude-inference",
    });
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();

    security.mockClear();
    await read();
    expect(valueReads()).toContain("fixture-tokens");
  });

  it("reads quota headers through one native inference given the lane's token and profile", async () => {
    const selected = profileDir(".claude", "synthetic-personal");
    const work = endedLogin(".claude-work");
    listProfiles(work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());

    const providers = await read(["--allow-claude-inference"]);
    const report = lane(providers, work);
    expect(report).toMatchObject({
      source: "cli",
      state: { status: "fresh", authStatus: "usable" },
    });
    expect(report.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "seven_day",
    ]);
    expect(report.state.sourcesTried).toEqual([
      "oauth-file",
      "keychain",
      "token-keychain",
      "claude-native-inference",
    ]);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(1);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledWith({
      env: {
        CLAUDE_CODE_OAUTH_TOKEN: "synthetic-inference-only-work",
        CLAUDE_CONFIG_DIR: work,
        CLAUDE_SECURESTORAGE_CONFIG_DIR: undefined,
      },
    });
    // The sibling lane's token never reaches the selected lane or the parent
    expect(process.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    expect(lane(providers, selected).source).toBe("oauth");
  });

  // The mapped-token cache contract permits same-token stale fallback, but
  // never fresh reuse: an in-place Keychain replacement changes no traced file.
  // Distinct vendor observations reject serving the previous token's snapshot.
  it.each(["flag", "environment"])(
    "reads mapped native quota again with max-age from %s",
    async (maxAgeSource) => {
      profileDir(".claude", "synthetic-personal");
      const work = endedLogin(".claude-work");
      listProfiles(work);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
      mapTokens([work, "fixture-tokens/work"]);
      await grant("fixture-tokens/work");
      const args = maxAgeSource === "flag" ? ["--max-age", "2m"] : [];
      if (maxAgeSource === "environment") vi.stubEnv("QUOTA_AXI_MAX_AGE", "2m");
      const readQuota = async (inference = true): Promise<ProviderQuota[]> =>
        JSON.parse(
          await command([
            "--json",
            ...args,
            ...(inference ? ["--allow-claude-inference"] : []),
          ]),
        ).providers;
      fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
      const first = await readQuota();
      const workKey = first.find(
        (p) => p.windows[0]?.percentRemaining === 96,
      )!.accountKey;
      const mapped = (providers: ProviderQuota[]) =>
        providers.find((p) => p.accountKey === workKey)!;
      expect(mapped(first).windows[0].percentRemaining).toBe(96);
      const second = await readQuota();
      expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(2);
      expect(second.every((p) => p.state.reused === undefined)).toBe(true);
      // A mapped lane disqualifies the whole Claude report, including siblings.
      expect(
        usageBearers().filter((t) => t === "synthetic-personal"),
      ).toHaveLength(2);

      const stale = mapped(await readQuota(false));
      expect(stale.state.status).toBe("stale");
      expect(stale.windows[0].percentRemaining).toBe(96);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-rotated");
      const replaced = mapped(await readQuota(false));
      expect(replaced.state.status).toBe("unavailable");
      expect(replaced.state.reused).toBeUndefined();
      expect(replaced.windows).toEqual([]);
      const updated = nativeSuccess();
      updated.windows[0].percentUsed = 70;
      updated.windows[0].percentRemaining = 30;
      fetchClaudeNativeQuota.mockResolvedValue(updated);
      expect(mapped(await readQuota()).windows[0].percentRemaining).toBe(30);
      expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(3);
    },
  );

  it("never freshly reuses a full-scope mapped-token reading", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-full-scope-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    const args = ["--max-age", "2m"];
    await read(args);
    const [second] = await read(args);
    expect(second.state.status).toBe("fresh");
    expect(second.state.reused).toBeUndefined();
    expect(usageBearers()).toEqual([
      "synthetic-full-scope-work",
      "synthetic-full-scope-work",
    ]);
    tokenItems.set("fixture-tokens/work", "synthetic-rejected-replacement");
    const [replaced] = await read(args);
    expect(replaced.state.status).toBe("auth_required");
    expect(replaced.windows).toEqual([]);
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();
  });

  it("never freshly reuses a report that coalesced a mapped-token lane", async () => {
    // One subscription reached twice: through a profile's own login, and
    // through the token mapped to a profile whose login has ended
    const personal = profileDir(".claude-personal", "synthetic-seat.login");
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", personal);
    listProfiles(personal, work);
    tokenItems.set("fixture-tokens/work", "synthetic-seat.mapped");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    const args = ["--max-age", "2m"];
    expect(await read(args)).toHaveLength(1);
    const second = await read(args);
    expect(second).toHaveLength(1);
    expect(second[0].state.reused).toBeUndefined();

    // The item now holds another subscription's token, and no traced file
    // changed: the next read still finds that account instead of hiding it
    tokenItems.set("fixture-tokens/work", "synthetic-other-seat.mapped");
    const replaced = await read(args);
    expect(replaced).toHaveLength(2);
    expect(lane(replaced, work).state).toMatchObject({ status: "fresh" });
    expect(lane(replaced, work).state.reused).toBeUndefined();
  });

  it("never freshly reuses a report that coalesced a lane serving its mapped token's stale reading", async () => {
    const personal = profileDir(".claude-personal", "synthetic-seat.login");
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", personal);
    listProfiles(personal, work);
    tokenItems.set("fixture-tokens/work", "synthetic-seat.mapped");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    const args = ["--max-age", "2m"];
    await read(args);

    // The mapped token is refused, so its lane falls back to the snapshot
    // that token wrote and folds into the same account's fresh reading
    rateLimited.set("synthetic-seat.mapped", "1800");
    const [folded, ...others] = await read(args);
    expect(others).toEqual([]);
    expect(folded.state.status).toBe("fresh");
    const asked = usageBearers().length;

    const [third] = await read(args);
    expect(third.state.reused).toBeUndefined();
    expect(usageBearers().length).toBeGreaterThan(asked);
  });

  it("asks the usage endpoint once for an inference-only token, then remembers the denial", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());

    await read(["--allow-claude-inference"]);
    await read(["--allow-claude-inference"]);
    await read();
    expect(usageBearers()).toEqual(["synthetic-inference-only-work"]);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(2);

    vi.setSystemTime(Date.parse(now) + 24 * 60 * 60_000 + 1);
    await read();
    expect(usageBearers()).toHaveLength(2);
  });

  it("reads headers for a mapped token the usage endpoint rate limited, without asking that endpoint again", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    rateLimited.set("synthetic-inference-only-work", "1800");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());

    // Without the opt-in the refusal is the report, and nothing is launched
    const [refused] = await read();
    expect(refused.state).toMatchObject({
      status: "rate_limited",
      error: "Claude quota endpoint rate limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    expect(refused.state.reason).toBeUndefined();
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();

    vi.setSystemTime(Date.parse(now) + 60_000);
    const [report] = await read(["--allow-claude-inference"]);
    expect(report).toMatchObject({
      source: "cli",
      state: { status: "fresh", authStatus: "usable" },
    });
    expect(report.state.sourcesTried).toEqual([
      "oauth-file",
      "keychain",
      "token-keychain",
      "claude-native-inference",
    ]);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(1);
    expect(usageBearers()).toEqual(["synthetic-inference-only-work"]);
    // The token answered through the inference, so only the profile's own
    // unusable login is a degraded source
    expect(report.state.degradedSources).toEqual([
      { source: "oauth-file", error: "credentials_invalid" },
    ]);
  });

  it("does not call a refused token usable when its inference fails too", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    rateLimited.set("synthetic-inference-only-work", undefined);
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => ({
      kind: "failure",
      error: "claude_native_process_failed",
      status: "unavailable",
    }));

    const [report] = await read(["--allow-claude-inference"]);
    expect(report.state).toMatchObject({
      status: "unavailable",
      error: "claude_native_process_failed",
    });
    expect(report.state.authStatus).not.toBe("usable");
    expect(report.windows).toEqual([]);
  });

  it("never follows a rejected mapped token or an unreachable vendor with an inference", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-rejected-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());

    const [rejected] = await read(["--allow-claude-inference"]);
    expect(rejected.state.status).toBe("auth_required");

    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    vi.mocked(fetch).mockRejectedValue(new TypeError("fetch failed"));
    const [unreachable] = await read(["--allow-claude-inference"]);
    expect(unreachable.state.status).not.toBe("fresh");
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();
  });

  it("serves the token's own cached inference reading as stale when inference is not allowed", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
    await read(["--allow-claude-inference"]);

    vi.setSystemTime(Date.parse(now) + 10 * 60_000);
    const [stale] = await read();
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(1);
    expect(stale).toMatchObject({
      source: "cache",
      state: {
        status: "stale",
        refreshedAt: now,
        error: "claude_env_usage_scope_unavailable",
        reason: "inference_opt_in_required",
      },
    });
    expect(stale.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "seven_day",
    ]);

    // Another token in the same item never inherits that snapshot
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-rotated");
    const [other] = await read();
    expect(other.state.status).toBe("unavailable");
    expect(other.windows).toEqual([]);
  });

  it.each(["token", "stored"])(
    "prefers current native 429 windows over the %s cache",
    async (cacheSource) => {
      profileDir(".claude", "synthetic-personal");
      const work = profileDir(".claude-work", "synthetic-work");
      listProfiles(work);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
      mapTokens([work, "fixture-tokens/work"]);
      await grant("fixture-tokens/work");
      if (cacheSource === "stored") await read();
      rateLimited.set("synthetic-work", "1800");
      if (cacheSource === "token") {
        fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
        await read(["--allow-claude-inference"]);
      }

      vi.setSystemTime(Date.parse(now) + 180_000);
      fetchClaudeNativeQuota.mockResolvedValue({
        kind: "failure",
        error: "claude_native_rate_limited",
        status: "rate_limited",
        retryAfter: "2026-09-15T10:30:00.000Z",
        windows: [
          {
            ...nativeSuccess().windows[0],
            percentUsed: 100,
            percentRemaining: 0,
          },
        ],
      });
      const report = lane(await read(["--allow-claude-inference"]), work);
      expect(report).toMatchObject({
        source: "cli",
        state: { status: "rate_limited", authStatus: "usable" },
        windows: [{ id: "five_hour", percentUsed: 100, percentRemaining: 0 }],
      });
      expect(report.state.stale).not.toBe(true);
    },
  );

  it.each(["token", "stored"])(
    "never puts the older %s cache back while a native 429's Retry-After replays",
    async (cacheSource) => {
      profileDir(".claude", "synthetic-personal");
      const work = profileDir(".claude-work", "synthetic-work");
      listProfiles(work);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
      mapTokens([work, "fixture-tokens/work"]);
      await grant("fixture-tokens/work");
      if (cacheSource === "stored") await read();
      rateLimited.set("synthetic-work", "1800");
      if (cacheSource === "token") {
        fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
        await read(["--allow-claude-inference"]);
      }

      vi.setSystemTime(Date.parse(now) + 180_000);
      fetchClaudeNativeQuota.mockResolvedValue({
        kind: "failure",
        error: "claude_native_rate_limited",
        status: "rate_limited",
        retryAfter: "2026-09-15T10:30:00.000Z",
        windows: [
          {
            ...nativeSuccess().windows[0],
            percentUsed: 100,
            percentRemaining: 0,
          },
        ],
      });
      await read(["--allow-claude-inference"]);
      const launched = fetchClaudeNativeQuota.mock.calls.length;

      // The vendor said 100% used. The replay cannot repeat those windows,
      // and the reading cached before them is no longer true
      vi.setSystemTime(Date.parse(now) + 360_000);
      const replayed = lane(await read(["--allow-claude-inference"]), work);
      expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(launched);
      expect(replayed.state).toMatchObject({
        status: "rate_limited",
        error: "claude_native_rate_limited",
        retryAfter: "2026-09-15T10:30:00.000Z",
      });
      expect(replayed.state.stale).not.toBe(true);
      expect(replayed.windows).toEqual([]);

      const bearers = usageBearers().filter(
        (bearer) => bearer !== "synthetic-personal",
      );
      const plain = lane(await read(), work);
      expect(plain.state).toMatchObject({
        status: "rate_limited",
        error: "claude_native_rate_limited",
        retryAfter: "2026-09-15T10:30:00.000Z",
      });
      expect(plain.state.stale).not.toBe(true);
      expect(plain.windows).toEqual([]);
      expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(launched);
      expect(
        usageBearers().filter((bearer) => bearer !== "synthetic-personal"),
      ).toEqual(bearers);

      vi.setSystemTime(Date.parse("2026-09-15T10:30:00.001Z"));
      rateLimited.delete("synthetic-work");
      fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
      const after = lane(await read(["--allow-claude-inference"]), work);
      expect(after.state.status).toBe("fresh");
    },
  );

  it("reports a native 429 that carries no windows as the refusal, not as an older reading", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
    await read(["--allow-claude-inference"]);

    vi.setSystemTime(Date.parse(now) + 180_000);
    fetchClaudeNativeQuota.mockResolvedValue({
      kind: "failure",
      error: "claude_native_rate_limited",
      status: "rate_limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    const [refused] = await read(["--allow-claude-inference"]);
    expect(refused.state).toMatchObject({
      status: "rate_limited",
      error: "claude_native_rate_limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    expect(refused.state.stale).not.toBe(true);
    expect(refused.windows).toEqual([]);

    const launched = fetchClaudeNativeQuota.mock.calls.length;
    const bearers = usageBearers();
    const [plain] = await read();
    expect(plain.state).toMatchObject({
      status: "rate_limited",
      error: "claude_native_rate_limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    expect(plain.state.stale).not.toBe(true);
    expect(plain.windows).toEqual([]);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(launched);
    expect(usageBearers()).toEqual(bearers);
  });

  it.each([false, true])(
    "does not assert usability from a scope memo with cached quota: %s",
    async (cached) => {
      const work = endedLogin(".claude-work");
      vi.stubEnv("CLAUDE_CONFIG_DIR", work);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
      mapTokens([work, "fixture-tokens/work"]);
      await grant("fixture-tokens/work");
      fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
      const [first] = await read(cached ? ["--allow-claude-inference"] : []);
      expect(first.state.authStatus).toBe("usable");

      vi.setSystemTime(Date.parse(now) + 60_000);
      const [memo] = await read();
      expect(memo.state.authStatus).not.toBe("usable");
      expect(memo.state.status).toBe(cached ? "stale" : "unavailable");
      fetchClaudeNativeQuota.mockResolvedValue({
        kind: "failure",
        error: "claude_native_quota_unavailable",
        status: "unavailable",
      });
      const [rejected] = await read(["--allow-claude-inference"]);
      expect(rejected.state.authStatus).not.toBe("usable");
      const calls = fetchClaudeNativeQuota.mock.calls.length;
      const [replayed] = await read(["--allow-claude-inference"]);
      expect(replayed.state.authStatus).not.toBe("usable");
      const [plain] = await read();
      expect(plain.state.status).toBe(cached ? "stale" : "unavailable");
      expect(plain.state.error).toBe("claude_env_usage_scope_unavailable");
      expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(calls);
      expect(usageBearers()).toEqual(["synthetic-inference-only-work"]);
    },
  );

  it.each([
    [false, ["--json"]],
    [true, ["--json"]],
    [false, []],
    [true, []],
  ] as const)(
    "keeps inference advice honest for memo cache %s and output %j",
    async (cached, args) => {
      const work = endedLogin(".claude-work");
      vi.stubEnv("CLAUDE_CONFIG_DIR", work);
      tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
      mapTokens([work, "fixture-tokens/work"]);
      await grant("fixture-tokens/work");
      const live = await command(["--full", "--json"]);
      expect(JSON.parse(live).providers[0].state.authStatus).toBe("usable");
      expect(live).toContain(
        "is usable but its token cannot read the quota endpoint",
      );
      if (cached) {
        fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
        await read(["--allow-claude-inference"]);
      }

      vi.setSystemTime(Date.parse(now) + 60_000);
      const output = await command(["--full", ...args]);
      expect(output).toContain(
        "the Keychain token mapped to the Claude account",
      );
      expect(output).toContain("was refused the quota endpoint's scope");
      expect(output).not.toContain("is usable");
      expect(output).toContain(
        "quota-axi --provider claude --allow-claude-inference",
      );
      expect(usageBearers()).toEqual(["synthetic-inference-only-work"]);
    },
  );

  it("does not assert usability after native failure despite a live scope denial", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockResolvedValue({
      kind: "failure",
      error: "claude_native_quota_unavailable",
      status: "unavailable",
    });
    const [report] = await read(["--allow-claude-inference"]);
    expect(report.state.authStatus).not.toBe("usable");
    expect(report.windows).toEqual([]);
  });

  it("reports a full-scope mapped token through the usage endpoint without inference", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-full-scope-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");

    const [report] = await read();
    expect(report).toMatchObject({
      source: "oauth",
      state: { status: "fresh" },
      account: { accountId: "account-synthetic-full-scope-work" },
    });
    expect(report.state.degradedSources).toContainEqual({
      source: "oauth-file",
      error: "credentials_invalid",
    });
    expect(fetchClaudeNativeQuota).not.toHaveBeenCalled();
  });

  it("treats a rejected mapped token as that lane's sign-out and retires its snapshot", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-full-scope-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    await read();
    expect(writtenState()).toContain('"provider": "claude"');

    tokenItems.set("fixture-tokens/work", "synthetic-rejected-work");
    const [rejected] = await read();
    expect(rejected.state).toMatchObject({
      status: "auth_required",
      error: "Claude sign-in required",
    });
    expect(rejected.windows).toEqual([]);
  });

  it("does not let a rejected mapped token sign out a lane whose own login was only rate limited", async () => {
    profileDir(".claude", "synthetic-personal");
    const work = profileDir(".claude-work", "synthetic-work");
    listProfiles(work);
    rateLimited.set("synthetic-work", "600");
    tokenItems.set("fixture-tokens/work", "synthetic-rejected-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");

    const report = lane(await read(), work);
    expect(report.state).toMatchObject({
      status: "rate_limited",
      error: "Claude quota endpoint rate limited",
      retryAfter: "2026-09-15T10:10:00.000Z",
    });
    expect(report.state.sourcesTried).toContain("token-keychain");
  });

  it("leaves the mapped item unread when the selected lane has an environment token", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "synthetic-inference-only-env");
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");

    const [report] = await read();
    expect(report.state.error).toBe("claude_env_usage_scope_unavailable");
    expect(JSON.stringify(security.mock.calls)).not.toContain("fixture-tokens");
    expect(usageBearers()).toEqual(["synthetic-inference-only-env"]);
  });

  it("keeps a stored sign-out from speaking for a lane whose mapped token is withheld", async () => {
    const selected = profileDir(".claude", "synthetic-personal");
    const work = profileDir(".claude-work", "synthetic-rejected-stored");
    listProfiles(work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);

    const providers = await read();
    expect(lane(providers, selected).state.status).toBe("fresh");
    const report = lane(providers, work);
    expect(report.state).toMatchObject({
      error: "keychain_prompt_required",
      reason: "keychain_access_required",
      remedyCommand: `env -u QUOTA_AXI_CLAUDE_PROFILES -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR='${work}' quota-axi --provider claude --allow-keychain-prompt`,
    });
  });

  it.each([false, true])(
    "grants a mapped sibling despite an inherited env token (default: %s)",
    async (isDefault) => {
      const personal = isDefault
        ? endedLogin(".claude")
        : profileDir(".claude", "synthetic-personal");
      const work = endedLogin(".claude-work");
      const target = isDefault ? personal : work;
      const selected = isDefault ? work : personal;
      vi.stubEnv("CLAUDE_CONFIG_DIR", selected);
      vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "synthetic-selected-env");
      listProfiles(personal, work);
      tokenItems.set("fixture-tokens/target", "synthetic-target");
      mapTokens([target, "fixture-tokens/target"]);

      const output = JSON.parse(await command(["--full", "--json"]));
      const report = lane(output.providers, target);
      const selector = isDefault
        ? "-u CLAUDE_CONFIG_DIR"
        : `CLAUDE_CONFIG_DIR='${target}'`;
      const remedy = `env -u QUOTA_AXI_CLAUDE_PROFILES -u CLAUDE_CODE_OAUTH_TOKEN ${selector} quota-axi --provider claude --allow-keychain-prompt`;
      expect(report.state.remedyCommand).toBe(remedy);
      expect(output.help).toContain(
        `Tell your user: run \`${remedy}\` once and approve Keychain access ("Always Allow") so quota-axi can read live quota for the Claude account ${report.accountKey}.`,
      );
      expect(valueReads()).not.toContain("fixture-tokens");

      vi.stubEnv("QUOTA_AXI_CLAUDE_PROFILES", undefined);
      vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", undefined);
      vi.stubEnv("CLAUDE_CONFIG_DIR", isDefault ? undefined : target);
      const [granted] = await read(["--allow-keychain-prompt"]);
      expect(granted.state.status).toBe("fresh");
      expect(valueReads()).toContain("fixture-tokens");
      expect(usageBearers()).toContain("synthetic-target");

      security.mockClear();
      vi.stubEnv("CLAUDE_CONFIG_DIR", selected);
      vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", "synthetic-selected-env");
      listProfiles(personal, work);
      expect(lane(await read(), target).state.status).toBe("fresh");
      expect(valueReads()).toContain("fixture-tokens");
    },
  );

  it("skips the mapped item off macOS and keeps the stored verdict", async () => {
    Object.defineProperty(process, "platform", {
      value: "linux",
      configurable: true,
    });
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    mapTokens([work, "fixture-tokens/work"]);

    const [report] = await read(["--allow-keychain-prompt"]);
    expect(security).not.toHaveBeenCalled();
    expect(report.state).toMatchObject({
      status: "auth_required",
      error: "credentials_invalid",
    });
    expect(report.attempts).toContainEqual({
      source: "token-keychain",
      status: "skipped",
      error: "keychain_unsupported_platform",
    });
  });

  it("reports an item that holds no bearer as an invalid source", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", '{"not": "a bearer"}');
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");

    const [report] = await read();
    expect(fetch).not.toHaveBeenCalled();
    expect(report.attempts).toContainEqual({
      source: "token-keychain",
      status: "skipped",
      error: "credentials_invalid",
      credentialPresent: true,
    });
  });

  it("lists the mapped item in auth without a value until it is granted", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    const { authCommand } = await import("../src/commands.js");
    const auth = async () =>
      JSON.parse(
        await authCommand(["--provider", "claude", "--json"], undefined),
      ).auth[0].sources;

    expect(await auth()).toContainEqual({
      source: "token-keychain",
      status: "skipped",
      error: "keychain_prompt_required",
      credentialPresent: true,
    });
    expect(valueReads()).toEqual([]);
    await grant("fixture-tokens/work");
    expect(await auth()).toContainEqual({
      source: "token-keychain",
      status: "available",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("never writes or prints the mapped token or the item's names", async () => {
    profileDir(".claude", "synthetic-personal");
    const work = endedLogin(".claude-work");
    listProfiles(work);
    const item = "fixture-tokens/fixture-account-zeta";
    tokenItems.set(item, "synthetic-inference-only-work");
    mapTokens([work, item]);
    await grant(item);
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());

    const outputs = [
      await command(["--full", "--json", "--allow-claude-inference"]),
      await command(["--full", "--allow-claude-inference"]),
      await command(["--tui", "--once", "--full"]),
      await command(["--json"]),
    ].join("\n");
    expect(fetchClaudeNativeQuota).toHaveBeenCalled();
    for (const surface of [outputs, writtenState()]) {
      expect(surface).not.toContain("synthetic-inference-only-work");
      expect(surface).not.toContain("fixture-tokens");
      expect(surface).not.toContain("fixture-account-zeta");
    }
    const ledger = join(
      home,
      "cache",
      "quota-axi",
      "claude-vendor-backoff.json",
    );
    expect(statSync(ledger).mode & 0o777).toBe(0o600);
  });
});

describe("per-lane vendor back-off", () => {
  it("does not ask the usage endpoint again before a lane's Retry-After", async () => {
    const selected = profileDir(".claude", "synthetic-personal");
    const work = profileDir(".claude-work", "synthetic-work");
    listProfiles(work);
    rateLimited.set("synthetic-work", "1800");

    const first = lane(await read(), work);
    expect(first.state).toMatchObject({
      status: "rate_limited",
      error: "Claude quota endpoint rate limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    expect(usageBearers()).toEqual(["synthetic-personal", "synthetic-work"]);

    rateLimited.clear();
    vi.setSystemTime(Date.parse(now) + 10 * 60_000);
    const providers = await read();
    const second = lane(providers, work);
    expect(second.state).toMatchObject({
      status: "rate_limited",
      error: "Claude quota endpoint rate limited",
      retryAfter: "2026-09-15T10:30:00.000Z",
    });
    // The healthy sibling is still read; the refused lane sends nothing
    expect(lane(providers, selected).state.status).toBe("fresh");
    expect(usageBearers()).toEqual([
      "synthetic-personal",
      "synthetic-work",
      "synthetic-personal",
    ]);

    vi.setSystemTime(Date.parse(now) + 30 * 60_000);
    expect(lane(await read(), work).state.status).toBe("fresh");
  });

  it("serves the lane's cached windows while the back-off is in force", async () => {
    profileDir(".claude", "synthetic-personal");
    const work = profileDir(".claude-work", "synthetic-work");
    listProfiles(work);
    await read();
    rateLimited.set("synthetic-work", "1800");
    vi.setSystemTime(Date.parse(now) + 60_000);
    await read();
    const calls = usageBearers().length;

    vi.setSystemTime(Date.parse(now) + 5 * 60_000);
    const stale = lane(await read(), work);
    expect(stale).toMatchObject({
      source: "cache",
      state: { status: "stale", refreshedAt: now },
    });
    expect(usageBearers().length).toBe(calls + 1);
  });

  it("uses a fixed five-minute floor when the vendor names no Retry-After, and never publishes it", async () => {
    profileDir(".claude", "synthetic-personal");
    const work = profileDir(".claude-work", "synthetic-forbidden-work");
    listProfiles(work);

    const first = lane(await read(), work);
    expect(first.state.error).toBe("Claude quota unavailable (403)");
    expect(first.state.retryAfter).toBeUndefined();

    vi.setSystemTime(Date.parse(now) + 4 * 60_000);
    const replayed = lane(await read(), work);
    expect(replayed.state.error).toBe("Claude quota unavailable (403)");
    expect(replayed.state.retryAfter).toBeUndefined();
    expect(
      usageBearers().filter((bearer) => bearer.includes("forbidden")),
    ).toHaveLength(1);

    vi.setSystemTime(Date.parse(now) + 5 * 60_000);
    await read();
    expect(
      usageBearers().filter((bearer) => bearer.includes("forbidden")),
    ).toHaveLength(2);
  });

  it("leaves the single selected profile asking every time", async () => {
    const work = profileDir(".claude-work", "synthetic-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    rateLimited.set("synthetic-work", "1800");

    await read();
    await read();
    expect(usageBearers()).toEqual(["synthetic-work", "synthetic-work"]);
    expect(writtenState()).not.toContain("claude-vendor-backoff");
  });

  it("does not launch another inference before a rate-limited native read's Retry-After", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => ({
      kind: "failure",
      error: "claude_native_rate_limited",
      status: "rate_limited",
      retryAfter: "2026-09-15T10:20:00.000Z",
    }));

    const [first] = await read(["--allow-claude-inference"]);
    expect(first.state).toMatchObject({
      status: "rate_limited",
      error: "claude_native_rate_limited",
      retryAfter: "2026-09-15T10:20:00.000Z",
      authStatus: "usable",
    });
    vi.setSystemTime(Date.parse(now) + 10 * 60_000);
    const [second] = await read(["--allow-claude-inference"]);
    expect(second.state).toMatchObject({
      status: "rate_limited",
      retryAfter: "2026-09-15T10:20:00.000Z",
    });
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.parse(now) + 20 * 60_000);
    fetchClaudeNativeQuota.mockImplementation(async () => nativeSuccess());
    const [third] = await read(["--allow-claude-inference"]);
    expect(third.state.status).toBe("fresh");
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(2);
  });

  it("does not relaunch an inference the vendor refused for five minutes", async () => {
    const work = endedLogin(".claude-work");
    vi.stubEnv("CLAUDE_CONFIG_DIR", work);
    tokenItems.set("fixture-tokens/work", "synthetic-inference-only-work");
    mapTokens([work, "fixture-tokens/work"]);
    await grant("fixture-tokens/work");
    fetchClaudeNativeQuota.mockImplementation(async () => ({
      kind: "failure",
      error: "claude_native_quota_unavailable",
      status: "unavailable",
    }));

    await read(["--allow-claude-inference"]);
    vi.setSystemTime(Date.parse(now) + 4 * 60_000);
    const [replayed] = await read(["--allow-claude-inference"]);
    expect(replayed.state.error).toBe("claude_native_quota_unavailable");
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(1);

    // A local failure to run the client is not a vendor refusal
    vi.setSystemTime(Date.parse(now) + 6 * 60_000);
    fetchClaudeNativeQuota.mockImplementation(async () => ({
      kind: "failure",
      error: "claude_native_timeout",
      status: "unavailable",
    }));
    await read(["--allow-claude-inference"]);
    await read(["--allow-claude-inference"]);
    expect(fetchClaudeNativeQuota).toHaveBeenCalledTimes(3);
  });
});
