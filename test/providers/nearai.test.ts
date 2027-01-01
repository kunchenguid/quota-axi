import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { providerPresence } from "../../src/lib/source-attempts.js";
import type { ProviderOptions } from "../../src/types.js";
import {
  NEAR_AI_REFRESH_SOURCE,
  NEAR_AI_SESSION_SOURCE,
  createNearAiAdapter,
  defaultNearAiSessionPath,
  resolveNearAiSession,
} from "../../src/providers/nearai.js";

const NOW = Date.parse("2027-02-01T12:00:00.000Z");
const FUTURE = new Date(NOW + 60 * 60 * 1000).toISOString();
const PAST = new Date(NOW - 60 * 1000).toISOString();

let tempDir: string;
let sessionPath: string;
let binDir: string;
const savedEnv: Record<string, string | undefined> = {};

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "quota-axi-nearai-"));
  sessionPath = join(tempDir, "session.json");
  binDir = join(tempDir, "bin");
  for (const key of ["NEAR_AI_SESSION_FILE", "PATH"]) {
    savedEnv[key] = process.env[key];
  }
  process.env.NEAR_AI_SESSION_FILE = sessionPath;
  process.env.PATH = binDir;
});

afterEach(() => {
  for (const key of Object.keys(savedEnv)) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.unstubAllGlobals();
  rmSync(tempDir, { recursive: true, force: true });
});

function writeSession(value: unknown): void {
  writeFileSync(sessionPath, JSON.stringify(value), { mode: 0o600 });
}

function sessionFixture(overrides: Record<string, unknown> = {}) {
  return {
    organizationId: "org-near-fixture",
    accessToken: "stored-access-token-fixture",
    refreshToken: "rt_never_read_or_sent_fixture",
    refreshTokenExpiration: "2027-02-08T12:00:00Z",
    expiresAt: FUTURE,
    ...overrides,
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  headers?: Record<string, string>,
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function options(refreshCredentials = false): ProviderOptions {
  return { allowKeychainPrompt: false, refreshCredentials };
}

function makeAdapter(fetchImpl: typeof fetch) {
  return createNearAiAdapter({
    fetch: fetchImpl,
    now: () => NOW,
  });
}

/** Install a real executable `near-ai-session` script into the sandbox PATH. */
function installKeeperScript(body: string): string {
  const marker = join(tempDir, "keeper-ran.txt");
  const script = join(binDir, "near-ai-session");
  mkdirSync(binDir, { recursive: true });
  const content = `#!${process.execPath}\nconst fs = require("node:fs");\nfs.writeFileSync(${JSON.stringify(marker)}, "ran");\n${body}\n`;
  writeFileSync(script, content);
  chmodSync(script, 0o755);
  return marker;
}

describe("nearai session resolution", () => {
  it("resolves NEAR_AI_SESSION_FILE first, then XDG_CONFIG_HOME, then ~/.config", () => {
    expect(
      defaultNearAiSessionPath({
        NEAR_AI_SESSION_FILE: sessionPath,
        XDG_CONFIG_HOME: "/xdg",
        HOME: "/home/u",
      }),
    ).toBe(sessionPath);
    expect(
      defaultNearAiSessionPath({ XDG_CONFIG_HOME: "/xdg", HOME: "/home/u" }),
    ).toBe(join("/xdg", "near-ai", "session.json"));
    const fallback = defaultNearAiSessionPath({});
    expect(fallback.endsWith(join(".config", "near-ai", "session.json"))).toBe(
      true,
    );
  });
});

describe("nearai adapter", () => {
  it("reads balance with the session access token and publishes USD credits", async () => {
    writeSession(sessionFixture());
    const calls: { url: string; auth: string | null; ua: string | null }[] = [];
    const adapter = makeAdapter(async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({
        url: String(input),
        auth: headers.get("authorization"),
        ua: headers.get("user-agent"),
      });
      return jsonResponse({
        organization_id: "org-near-fixture",
        remaining: 9745033776,
      });
    });

    const result = await adapter.fetchQuota(options(false));

    expect(result.state.status).toBe("fresh");
    expect(result.state.stale).toBe(false);
    expect(result.credits).toEqual({ remaining: 9.745033776, unit: "usd" });
    expect(result.windows).toEqual([]);
    expect(result.label).toBe("NEAR AI");
    expect(result.provider).toBe("nearai");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      "https://cloud-platform.near.ai/v1/organizations/org-near-fixture/usage/balance",
    );
    expect(calls[0].auth).toBe("Bearer stored-access-token-fixture");
    expect(calls[0].ua).toMatch(/^quota-axi\//);
    expect(providerPresence(result, adapter)).toBe("live");
    expect(JSON.stringify(result)).not.toContain(
      "rt_never_read_or_sent_fixture",
    );
  });

  it("reports an absent session file as not set up without any network call", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const adapter = makeAdapter(fetchImpl as unknown as typeof fetch);
    const result = await adapter.fetchQuota(options(true));

    expect(result.state.status).toBe("auth_required");
    expect(result.attempts).toEqual([
      { source: NEAR_AI_SESSION_SOURCE, status: "skipped" },
    ]);
    expect(providerPresence(result, adapter)).toBe("absent");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", "not-json"],
    ["non-object", JSON.stringify([1, 2])],
  ])("marks %s as a present broken store, not absence", async (_label, raw) => {
    writeFileSync(sessionPath, raw);
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const adapter = makeAdapter(fetchImpl as unknown as typeof fetch);
    const result = await adapter.fetchQuota(options(false));

    expect(providerPresence(result, adapter)).toBe("attention");
    expect(result.attempts?.every((a) => a.credentialPresent === true)).toBe(
      true,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("never sends non-literal access tokens as header values", async () => {
    writeSession(sessionFixture({ accessToken: "$NEAR_SESSION_TOKEN" }));
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const adapter = makeAdapter(fetchImpl as unknown as typeof fetch);
    const result = await adapter.fetchQuota(options(true));

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(result.attempts?.every((a) => a.credentialPresent === true)).toBe(
      true,
    );
  });

  it("discovers the single active organization without writing to the session file", async () => {
    const original = sessionFixture({ organizationId: undefined });
    writeSession(original);
    const before = readFileSync(sessionPath, "utf8");
    const urls: string[] = [];
    const adapter = makeAdapter(async (input) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith("/v1/organizations")) {
        return jsonResponse({
          organizations: [
            { id: "org-discovered", is_active: true },
            { id: "org-old", is_active: false },
          ],
        });
      }
      return jsonResponse({ remaining: 2_500_000_000 });
    });

    const result = await adapter.fetchQuota(options(false));

    expect(result.state.status).toBe("fresh");
    expect(result.credits?.remaining).toBe(2.5);
    expect(urls).toEqual([
      "https://cloud-platform.near.ai/v1/organizations",
      "https://cloud-platform.near.ai/v1/organizations/org-discovered/usage/balance",
    ]);
    expect(readFileSync(sessionPath, "utf8")).toBe(before);
  });

  it("refuses to guess between several active organizations", async () => {
    writeSession(sessionFixture({ organizationId: undefined }));
    const urls: string[] = [];
    const adapter = makeAdapter(async (input) => {
      urls.push(String(input));
      return jsonResponse({
        organizations: [
          { id: "org-a", is_active: true },
          { id: "org-b", is_active: true },
        ],
      });
    });

    const result = await adapter.fetchQuota(options(false));
    expect(result.state.status).toBe("error");
    expect(result.state.error).toBe("near_ai_organization_unresolved");
    expect(urls).toHaveLength(1);
  });

  it("probes a stored-expired access token rather than skipping it", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    let sentAuth: string | null = null;
    const adapter = makeAdapter(async (_input, init) => {
      sentAuth = new Headers(init?.headers).get("authorization");
      return jsonResponse({ remaining: 1_000_000_000 });
    });

    const result = await adapter.fetchQuota(options(false));
    expect(sentAuth).toBe("Bearer stored-access-token-fixture");
    expect(result.state.status).toBe("fresh");
  });

  it("treats HTTP 403 as non-definitive and never delegates refresh on it", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    const marker = installKeeperScript("process.exit(0);");
    const adapter = makeAdapter(async () => new Response("", { status: 403 }));

    const result = await adapter.fetchQuota(options(true));
    expect(result.state.status).toBe("unavailable");
    expect(result.state.error).toBe("provider_error:403");
    expect(result.state.authStatus).toBeUndefined();
    expect(existsSync(marker)).toBe(false);
  });

  it("reports HTTP 429 as rate_limited with retryAfter", async () => {
    writeSession(sessionFixture());
    const adapter = makeAdapter(
      async () =>
        new Response("", {
          status: 429,
          headers: { "retry-after": "120" },
        }),
    );

    const result = await adapter.fetchQuota(options(false));
    expect(result.state.status).toBe("rate_limited");
    expect(result.state.retryAfter).toBeDefined();
  });

  it("reports soft expiry after a rejected refreshable token when refreshCredentials is false", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    const marker = installKeeperScript("process.exit(0);");
    const fetchImpl = vi.fn(async () => new Response("", { status: 401 }));
    const adapter = makeAdapter(fetchImpl as unknown as typeof fetch);

    const result = await adapter.fetchQuota(options(false));
    expect(result.state.status).toBe("unavailable");
    expect(result.state.authStatus).toBe("expired_refreshable");
    expect(result.state.reason).toBe("credentials_expired");
    expect(result.state.remedyCommand).toBe("near-ai-session refresh");
    expect(
      result.attempts?.some((a) => a.source === NEAR_AI_REFRESH_SOURCE),
    ).toBe(false);
    expect(existsSync(marker)).toBe(false);
    expect(JSON.stringify(result)).not.toContain(
      "rt_never_read_or_sent_fixture",
    );
  });

  it("reports hard sign-out with login remedy when rejected with no refresh token", async () => {
    const fixture = sessionFixture();
    delete (fixture as Record<string, unknown>).refreshToken;
    writeSession(fixture);
    const adapter = makeAdapter(async () => new Response("", { status: 401 }));

    const result = await adapter.fetchQuota(options(true));
    expect(result.state.status).toBe("auth_required");
    expect(result.state.authStatus).toBe("unusable");
    expect(result.state.remedyCommand).toBe("near-ai-session login");
  });

  it("delegates a stored-expired rejected token to near-ai-session refresh, re-reads the file, and retries once", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    const marker = installKeeperScript(`
const p = process.env.NEAR_AI_SESSION_FILE;
const s = JSON.parse(fs.readFileSync(p, "utf8"));
fs.writeFileSync(p, JSON.stringify({ ...s, accessToken: "access-after-delegate", expiresAt: "2099-01-01T00:00:00Z" }));
`);
    const bearers: string[] = [];
    const adapter = makeAdapter(async (_input, init) => {
      const bearer = new Headers(init?.headers).get("authorization") ?? "";
      bearers.push(bearer);
      if (bearer === "Bearer stored-access-token-fixture") {
        return new Response("", { status: 401 });
      }
      return jsonResponse({ remaining: 3_200_000_000 });
    });

    const result = await adapter.fetchQuota(options(true));

    expect(existsSync(marker)).toBe(true);
    expect(result.state.status).toBe("fresh");
    expect(result.credits?.remaining).toBe(3.2);
    expect(bearers).toEqual([
      "Bearer stored-access-token-fixture",
      "Bearer access-after-delegate",
    ]);
    expect(
      result.attempts?.some(
        (a) => a.source === NEAR_AI_REFRESH_SOURCE && a.status === "success",
      ),
    ).toBe(true);
    expect(JSON.stringify(result)).not.toContain(
      "rt_never_read_or_sent_fixture",
    );
  });

  it("re-reads a store already rewritten by another holder instead of spawning the delegate", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    const marker = installKeeperScript("process.exit(0);");
    let count = 0;
    const adapter = makeAdapter(async () => {
      count += 1;
      if (count === 1) {
        // Another holder rotates and persists before answering 401 here.
        writeSession(
          sessionFixture({
            accessToken: "already-rotated-elsewhere",
            expiresAt: FUTURE,
          }),
        );
        return new Response("", { status: 401 });
      }
      return new Response(JSON.stringify({ remaining: 7_000_000_000 }), {
        status: 200,
      });
    });

    const result = await adapter.fetchQuota(options(true));
    expect(result.state.status).toBe("fresh");
    expect(existsSync(marker)).toBe(false);
    expect(
      result.attempts?.some((a) => a.source === NEAR_AI_REFRESH_SOURCE),
    ).toBe(false);
  });

  it("delegates when stored-expired is false if file changed; otherwise skips delegate for non-expired stored token", async () => {
    // Stored token says fresh locally (expiresAt in future) but server rejected it:
    // delegate rule requires stored-expired + refresh token + rejection.
    writeSession(sessionFixture({ expiresAt: FUTURE }));
    const marker = installKeeperScript("process.exit(0);");
    const adapter = makeAdapter(async () => new Response("", { status: 401 }));

    const result = await adapter.fetchQuota(options(true));
    expect(existsSync(marker)).toBe(false);
    expect(result.state.authStatus).toBe("expired_refreshable");
  });

  it("records refresh_command_not_found and keeps soft expiry when keeper is absent from PATH", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    const adapter = makeAdapter(async () => new Response("", { status: 401 }));

    const result = await adapter.fetchQuota(options(true));
    expect(result.state.authStatus).toBe("expired_refreshable");
    const refreshAttempts = result.attempts?.filter(
      (a) => a.source === NEAR_AI_REFRESH_SOURCE,
    );
    expect(refreshAttempts).toEqual([
      {
        source: NEAR_AI_REFRESH_SOURCE,
        status: "skipped",
        error: "refresh_command_not_found",
      },
    ]);
  });

  it("retries once after a delegate that exits non-zero and still reports soft expiry", async () => {
    writeSession(sessionFixture({ expiresAt: PAST }));
    installKeeperScript("process.exit(2);");
    let count = 0;
    const adapter = makeAdapter(async () => {
      count += 1;
      return new Response("", { status: 401 });
    });

    const result = await adapter.fetchQuota(options(true));
    expect(count).toBe(2);
    expect(result.state.status).toBe("unavailable");
    expect(result.state.authStatus).toBe("expired_refreshable");
    expect(result.state.remedyCommand).toBe("near-ai-session refresh");
    expect(
      result.attempts?.some(
        (a) =>
          a.source === NEAR_AI_REFRESH_SOURCE &&
          a.error === "refresh_exit_status",
      ),
    ).toBe(true);
  });

  it("inspectAuth reports local presence and expiry without network access or refresh", async () => {
    const throwingFetch = vi.fn(async () => {
      throw new Error("inspectAuth must not fetch");
    });
    const adapter = makeAdapter(throwingFetch as unknown as typeof fetch);

    writeSession(sessionFixture());
    let report = await adapter.inspectAuth(options(false));
    expect(report.provider).toBe("nearai");
    expect(report.sources[0]).toMatchObject({
      source: NEAR_AI_SESSION_SOURCE,
      path: sessionPath,
      status: "available",
    });

    writeSession(sessionFixture({ expiresAt: PAST }));
    report = await adapter.inspectAuth(options(false));
    expect(report.sources[0].status).toBe("expired");

    writeFileSync(sessionPath, "{broken");
    report = await adapter.inspectAuth(options(false));
    expect(report.sources[0].status).toBe("invalid");

    rmSync(sessionPath);
    report = await adapter.inspectAuth(options(false));
    expect(report.sources[0].status).toBe("missing");
    expect(throwingFetch).not.toHaveBeenCalled();
  });

  it("resolveNearAiSession never exposes the refresh token value on any result", () => {
    writeSession(sessionFixture());
    const res = resolveNearAiSession(
      { NEAR_AI_SESSION_FILE: sessionPath },
      NOW,
      sessionPath,
    );
    expect(JSON.stringify(res)).not.toContain("rt_never_read_or_sent_fixture");
    expect(res.status).toBe("resolved");
  });
});
