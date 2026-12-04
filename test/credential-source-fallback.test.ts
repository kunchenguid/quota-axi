import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuotaAxiResponse } from "../src/types.js";

/**
 * A provider with more than one credential source must report the source that
 * works. These cases drive the real Kimi adapter through the public CLI output
 * a consumer reads, across the three shapes that matter: a working sibling
 * superseding a broken store, every source broken, and a first source that
 * answers on its own.
 *
 * Kimi's two stores are independent and consulted in a fixed order: Pi's own
 * `kimi-coding` entry first, then the Kimi Code CLI's credential file.
 */
const PI_ACCESS_TOKEN = "pi-kimi-access-token-fixture";
const CLI_ACCESS_TOKEN = "kimi-code-cli-access-token-fixture";

const originalEnv = {
  KIMI_CODE_HOME: process.env.KIMI_CODE_HOME,
  PI_CODING_AGENT_DIR: process.env.PI_CODING_AGENT_DIR,
  XDG_CACHE_HOME: process.env.XDG_CACHE_HOME,
  XDG_DATA_HOME: process.env.XDG_DATA_HOME,
};
let tempDir: string;

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  tempDir = mkdtempSync(join(tmpdir(), "quota-axi-source-fallback-"));
  process.env.KIMI_CODE_HOME = join(tempDir, "kimi-code");
  process.env.PI_CODING_AGENT_DIR = join(tempDir, "pi-agent");
  process.env.XDG_CACHE_HOME = join(tempDir, "cache");
  process.env.XDG_DATA_HOME = join(tempDir, "data");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  for (const [key, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(tempDir, { recursive: true, force: true });
  process.exitCode = undefined;
});

/** Kimi Code stores expiry as epoch seconds; quota-axi reads it in place. */
function expirySeconds(offsetSeconds: number): number {
  return Math.floor(Date.now() / 1_000) + offsetSeconds;
}

/** Pi's own credential store, holding a working `kimi-coding` OAuth record. */
function writePiKimiCredential(overrides: Record<string, unknown> = {}): void {
  mkdirSync(process.env.PI_CODING_AGENT_DIR!, { recursive: true });
  writeFileSync(
    join(process.env.PI_CODING_AGENT_DIR!, "auth.json"),
    JSON.stringify({
      "kimi-coding": {
        type: "oauth",
        access: PI_ACCESS_TOKEN,
        refresh: "pi-refresh-token-must-not-be-used",
        expires: Date.now() + 3_600_000,
        ...overrides,
      },
    }),
    { mode: 0o600 },
  );
}

/** The Kimi Code CLI's credential file for its default deployment. */
function writeKimiCodeCredential({
  accessToken = CLI_ACCESS_TOKEN,
  expiresAt = expirySeconds(3_600),
  refreshable = true,
}: {
  accessToken?: string;
  expiresAt?: number;
  refreshable?: boolean;
} = {}): void {
  const dir = join(process.env.KIMI_CODE_HOME!, "credentials");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "kimi-code.json"),
    JSON.stringify({
      access_token: accessToken,
      expires_at: expiresAt,
      ...(refreshable
        ? { refresh_token: "refresh-token-must-not-be-used" }
        : {}),
    }),
    { mode: 0o600 },
  );
}

/**
 * The vendor's own `/usages` body: a session and a weekly window that jointly
 * bound every model, so the report has one measurable `all_models` scope.
 */
const USAGES_PAYLOAD = {
  usages: {
    limit_5h: { used_ratio: 0.3, reset_time: "2035-01-01T05:00:00Z" },
    limit_7d: { used_ratio: 0.2, reset_time: "2035-01-05T05:00:00Z" },
  },
};

/** Answers usage only for the listed bearers, so the report names its real source. */
function stubUsageApi(acceptedTokens: string[]): { bearers: string[] } {
  const bearers: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_input: unknown, init?: RequestInit) => {
      const bearer = new Headers(init?.headers).get("authorization") ?? "";
      bearers.push(bearer);
      if (!acceptedTokens.some((token) => bearer === `Bearer ${token}`)) {
        return new Response(null, { status: 401 });
      }
      return new Response(JSON.stringify(USAGES_PAYLOAD), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return { bearers };
}

async function runQuota(args: string[]): Promise<string> {
  const { quotaCommand } = await import("../src/commands.js");
  return quotaCommand(["--provider", "kimi", ...args], {
    binPath: "quota-axi",
  });
}

/** The indented rows of one TOON block, so an empty block reads as empty. */
function blockRows(report: string, block: string): string[] {
  const rows: string[] = [];
  let inside = false;
  for (const line of report.split("\n")) {
    if (line.startsWith(`${block}[`)) {
      inside = true;
      continue;
    }
    if (!inside) continue;
    if (!line.startsWith("  ")) break;
    rows.push(line.trim());
  }
  return rows;
}

const attentionRows = (report: string): string[] =>
  blockRows(report, "attention");
const quotaRows = (report: string): string[] => blockRows(report, "quota");

// Every case reloads the provider graph so the fixture environment is read
// fresh, which costs more than the default per-test budget on a cold cache.
describe("per-provider credential source fallback", { timeout: 30_000 }, () => {
  it("reports live quota from the CLI credential when the Pi store is rejected", async () => {
    writePiKimiCredential();
    writeKimiCodeCredential();
    const api = stubUsageApi([CLI_ACCESS_TOKEN]);

    const report = await runQuota([]);

    expect(quotaRows(report)).toContainEqual(
      expect.stringContaining("kimi,all_models,70,"),
    );
    // The provider itself is healthy: the rejection belongs to the superseded
    // source's attention row, never to Kimi's own status.
    expect(attentionRows(report)).not.toContainEqual(
      expect.stringContaining("kimi,all,auth_required"),
    );
    expect(api.bearers).toContain(`Bearer ${CLI_ACCESS_TOKEN}`);
  });

  it("uses a stored-expired Pi credential the endpoint still accepts", async () => {
    // Both stores say expired. The CLI token really is dead, but the Pi
    // token's stored `expires` is stale metadata and the endpoint still
    // accepts it - so the reading must be fresh Pi quota, not a stale report.
    writePiKimiCredential({ expires: Date.now() - 3_600_000 });
    writeKimiCodeCredential({ expiresAt: expirySeconds(-3_600) });
    const api = stubUsageApi([PI_ACCESS_TOKEN]);

    const report = await runQuota([]);

    expect(quotaRows(report)).toContainEqual(
      expect.stringContaining("kimi,all_models,70,"),
    );
    expect(api.bearers).toContain(`Bearer ${PI_ACCESS_TOKEN}`);
    expect(attentionRows(report)).not.toContainEqual(
      expect.stringContaining("kimi,all,stale"),
    );
  });

  it("names the stored-expired store that answered as the reporting source", async () => {
    writePiKimiCredential({ expires: Date.now() - 3_600_000 });
    stubUsageApi([PI_ACCESS_TOKEN]);

    // The answering store is named in `--full`, where attempts and the tried
    // sources are reported.
    const parsed = JSON.parse(
      await runQuota(["--json", "--full"]),
    ) as QuotaAxiResponse;
    const kimi = parsed.providers[0];

    expect(kimi.state.sourcesTried).toContain("pi:kimi-coding");
    expect(
      kimi.attempts?.filter((attempt) => attempt.status === "success"),
    ).toEqual([{ source: "pi:kimi-coding", status: "success" }]);
    expect(kimi.state.status).toBe("fresh");
    expect(kimi.state.stale).toBe(false);
  });

  it("keeps the superseded Pi store visible as a degraded source", async () => {
    writePiKimiCredential();
    writeKimiCodeCredential();
    stubUsageApi([CLI_ACCESS_TOKEN]);

    const report = await runQuota([]);

    // The superseded source is named with the endpoint's own verdict rather
    // than the store's expiry field, because it was actually probed.
    expect(attentionRows(report)).toContain(
      'kimi,all,degraded_source,"pi:kimi-coding · provider_auth_rejected",none',
    );
  });

  it("names the superseded source in --json without demoting it to --full", async () => {
    writePiKimiCredential();
    writeKimiCodeCredential();
    stubUsageApi([CLI_ACCESS_TOKEN]);

    const parsed = JSON.parse(await runQuota(["--json"])) as QuotaAxiResponse;
    const kimi = parsed.providers[0];

    expect(kimi.state.status).toBe("fresh");
    expect(kimi.state.stale).toBe(false);
    expect(kimi.state.degradedSources).toEqual([
      { source: "pi:kimi-coding", error: "provider_auth_rejected" },
    ]);
  });

  it("still reports the auth problem when every source is broken", async () => {
    writePiKimiCredential();
    // Expired with no refresh path, so its rejection is a sign-out verdict
    // rather than soft expiry: nothing is left to supersede either store.
    writeKimiCodeCredential({
      expiresAt: expirySeconds(-3_600),
      refreshable: false,
    });
    const api = stubUsageApi([]);

    const report = await runQuota([]);

    expect(quotaRows(report)).toEqual([]);
    // The verdict is the endpoint's own rejection, not a store's expiry field.
    expect(attentionRows(report)).toContain(
      "kimi,all,auth_required,provider_auth_rejected,none",
    );
    expect(report).not.toMatch(/kimi,all_models/);
    // The stored-expired credential was empirically tested before the
    // sign-out verdict: its expiry field alone never decides.
    expect(api.bearers.length).toBeGreaterThan(0);
  });

  it("reports a rejected stored-expired store with a refresh token as refreshable, not signed out", async () => {
    // No Pi entry at all: the Kimi Code CLI store is the only source, and it
    // carries the rotation path the vendor CLI owns.
    writeKimiCodeCredential({ expiresAt: expirySeconds(-3_600) });
    const api = stubUsageApi([]);

    const report = await runQuota([]);

    expect(quotaRows(report)).toEqual([]);
    expect(attentionRows(report)).toContain(
      "kimi,all,unavailable,kimi_code_cli_credential_expired · reason credentials_expired (auth expired_refreshable),kimi",
    );
    expect(report).not.toContain("auth_required");
    expect(api.bearers.length).toBeGreaterThan(0);
  });

  it("adds no degraded row when the first source answers on its own", async () => {
    writePiKimiCredential();
    writeKimiCodeCredential();
    const api = stubUsageApi([PI_ACCESS_TOKEN]);

    const report = await runQuota([]);

    expect(quotaRows(report)).toContainEqual(
      expect.stringContaining("kimi,all_models,70,"),
    );
    expect(report).not.toContain("degraded_source");
    expect(api.bearers).not.toContain(`Bearer ${CLI_ACCESS_TOKEN}`);
  });

  it("still explains a fresh provider that reports no measurable scope", async () => {
    const { quotaCommand } = await import("../src/commands.js");
    const { PROVIDERS } = await import("../src/providers/index.js");
    const original = PROVIDERS.mimo;
    PROVIDERS.mimo = {
      id: "mimo",
      label: "MiMo",
      async fetchQuota() {
        return {
          provider: "mimo" as const,
          label: "MiMo",
          source: "api" as const,
          windows: [],
          state: {
            status: "fresh" as const,
            stale: false,
            refreshedAt: "2026-01-01T00:00:00.000Z",
          },
          attempts: [
            {
              source: "env:MIMO_API_KEY",
              status: "skipped" as const,
              error: "credentials_expired",
              credentialPresent: true,
            },
            { source: "pi:mimo", status: "success" as const },
          ],
        };
      },
      async inspectAuth() {
        return { provider: "mimo" as const, sources: [] };
      },
    };
    try {
      const report = await quotaCommand(["--provider", "mimo"], {
        binPath: "quota-axi",
      });

      expect(attentionRows(report)).toEqual([
        "mimo,all,no_quota,no measurable scope,none",
        'mimo,all,degraded_source,"env:MIMO_API_KEY · credentials_expired",none',
      ]);
    } finally {
      PROVIDERS.mimo = original;
    }
  });

  it("leaves a single-source provider's report unchanged", async () => {
    const { quotaCommand } = await import("../src/commands.js");
    const report = await quotaCommand(["--provider", "zai"], {
      binPath: "quota-axi",
    });

    expect(report).not.toContain("degraded_source");
    expect(attentionRows(report)).toContainEqual(
      expect.stringContaining("zai,all,auth_required"),
    );
  });
});
