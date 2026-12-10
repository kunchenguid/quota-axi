import { describe, expect, it, vi } from "vitest";
import {
  readCachedKimiProvider,
  writeCachedProviders,
} from "../../src/cache.js";
import type { KimiCodeCliCredentialSource } from "../../src/providers/kimi-code-cli-credential.js";
import { createKimiAdapter } from "../../src/providers/kimi.js";
import { createOmpKimiSource } from "../../src/providers/omp-kimi.js";
import type { KimiCredentialBroker } from "../../src/providers/pi-kimi-credential.js";

const NOW = Date.parse("2027-02-03T04:05:06.000Z");
const OPTIONS = { allowKeychainPrompt: false, refreshCredentials: false };
const FIVE_HOUR_RESET = NOW + 3_600_000;
const WEEK_RESET = NOW + 86_400_000;

function limit(id: string, usedFraction: number, resetsAt = WEEK_RESET) {
  return {
    window: { id, resetsAt },
    amount: { usedFraction, remainingFraction: 1 - usedFraction },
    status: "ok",
  };
}

function usage(
  limits: unknown[],
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    reports: [
      { provider: "kimi-code", fetchedAt: NOW - 60_000, limits, ...overrides },
    ],
    accountsWithoutUsage: [],
  });
}

const LIMITS = [
  limit("7d", 0.03),
  limit("5h", 0.25, FIVE_HOUR_RESET),
  limit("limit_7d", 0.0256),
];

const PI_PAYLOAD = {
  usage: { limit: 100, used: 40, resetTime: "2027-02-08T17:00:00Z" },
  limits: [],
};

function harness(options: {
  output?: () => Promise<string>;
  installed?: boolean;
  piKey?: string;
}) {
  const execFileText = vi.fn(
    async (..._args: unknown[]) =>
      await (options.output ?? (async () => usage(LIMITS)))(),
  );
  const broker: KimiCredentialBroker = {
    resolve: vi.fn(async () =>
      options.piKey
        ? { status: "available" as const, credential: options.piKey }
        : { status: "missing" as const },
    ),
    inspect: vi.fn(async () => "missing" as const),
  };
  const cliCredentialSource: KimiCodeCliCredentialSource = {
    select: vi.fn(async () => ({ contextId: "a".repeat(64) }) as never),
    resolve: vi.fn(async () => ({ status: "missing" as const })),
    inspect: vi.fn(async () => "missing" as const),
  };
  const fetch = vi.fn(
    async () =>
      new Response(JSON.stringify(PI_PAYLOAD), {
        headers: { "content-type": "application/json" },
      }),
  );
  const readCachedProvider = vi.fn(readCachedKimiProvider);
  const deleteCachedProvider = vi.fn();
  const adapter = createKimiAdapter({
    broker,
    cliCredentialSource,
    fetch,
    readCachedProvider,
    deleteCachedProvider,
    now: () => NOW,
    ompSource: createOmpKimiSource({
      findCommandPath: async () =>
        options.installed === false ? undefined : "/synthetic/bin/omp",
      execFileText,
      now: () => NOW,
    }),
  });
  return {
    adapter,
    execFileText,
    broker,
    fetch,
    readCachedProvider,
    deleteCachedProvider,
  };
}

describe("Kimi quota through omp", () => {
  it("answers first, with the existing Kimi window ids", async () => {
    const { adapter, execFileText, broker, fetch } = harness({
      piKey: "synthetic-key",
    });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      provider: "kimi",
      source: "cli",
      state: {
        status: "fresh",
        refreshedAt: new Date(NOW - 60_000).toISOString(),
        sourcesTried: ["omp:kimi-code"],
      },
      attempts: [{ source: "omp:kimi-code", status: "success" }],
    });
    expect(report.windows).toEqual([
      {
        id: "five_hour",
        label: "session",
        kind: "session",
        percentUsed: 25,
        percentRemaining: 75,
        windowSeconds: 18_000,
        resetsAt: new Date(FIVE_HOUR_RESET).toISOString(),
      },
      {
        id: "weekly",
        label: "week",
        kind: "weekly",
        percentUsed: 3,
        percentRemaining: 97,
        windowSeconds: 604_800,
        resetsAt: new Date(WEEK_RESET).toISOString(),
      },
    ]);
    const [command, args, timeout, spawn] = execFileText.mock.calls[0];
    expect(command).toBe("/synthetic/bin/omp");
    expect(args).toEqual([
      "usage",
      "--json",
      "--redact",
      "--provider",
      "kimi-code",
      "--no-extensions",
    ]);
    expect(timeout).toBe(15_000);
    expect(spawn).toMatchObject({ env: { OMP_SKIP_SETUP: "1" } });
    expect(broker.resolve).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["7d", 0.6, 0.2],
    ["limit_7d", 0.2, 0.6],
  ])("bounds the week by the more-used %s", async (_name, week, limitWeek) => {
    const { adapter } = harness({
      output: async () =>
        usage([limit("7d", week), limit("limit_7d", limitWeek)]),
    });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report.windows).toMatchObject([
      { id: "weekly", percentUsed: 60, percentRemaining: 40 },
    ]);
  });

  it.each([
    [
      "omp_kimi_report_missing",
      "skipped",
      async () => JSON.stringify({ reports: [], accountsWithoutUsage: [] }),
    ],
    [
      "omp_kimi_usage_unavailable",
      "failed",
      async () =>
        JSON.stringify({
          reports: [],
          accountsWithoutUsage: [{ provider: "kimi-code", type: "oauth" }],
        }),
    ],
    [
      "omp_usage_failed",
      "failed",
      async () => {
        throw Object.assign(new Error("secret@example.com"), { code: 1 });
      },
    ],
    [
      "omp_usage_timeout",
      "failed",
      async () => {
        throw Object.assign(new Error("killed"), { killed: true });
      },
    ],
    ["omp_usage_malformed_json", "failed", async () => "not json"],
    ["omp_kimi_usage_invalid", "failed", async () => usage([])],
    [
      "omp_kimi_usage_outdated",
      "failed",
      async () => usage(LIMITS, { fetchedAt: NOW - 3_600_000 }),
    ],
  ])("hands over to the next source on %s", async (error, status, output) => {
    const { adapter } = harness({ output, piKey: "synthetic-key" });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "api",
      state: {
        status: "fresh",
        sourcesTried: ["omp:kimi-code", "pi:kimi-coding"],
      },
      attempts: [
        { source: "omp:kimi-code", status, error },
        { source: "pi:kimi-coding", status: "success" },
      ],
    });
    expect(JSON.stringify(report)).not.toContain("secret@example.com");
  });

  it("serves its own cached numbers as stale, never as a sign-out", async () => {
    const first = await harness({}).adapter.fetchQuota(OPTIONS);
    writeCachedProviders([first]);
    const { adapter, deleteCachedProvider } = harness({
      output: async () => {
        throw new Error("exit 1");
      },
    });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "cache",
      state: { status: "stale", error: "omp_usage_failed" },
    });
    expect(report.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "weekly",
    ]);
    expect(deleteCachedProvider).not.toHaveBeenCalled();
  });

  it("leaves the verdict to the other sources when omp is not installed", async () => {
    const { adapter, execFileText } = harness({ installed: false });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report.state).toMatchObject({
      status: "auth_required",
      error: "kimi_credential_unavailable",
    });
    expect(report.attempts?.[0]).toEqual({
      source: "omp:kimi-code",
      status: "skipped",
      error: "omp_cli_unavailable",
    });
    expect(execFileText).not.toHaveBeenCalled();
  });

  it.each([
    [true, "available"],
    [false, "missing"],
  ])("lists the source in auth (installed: %s)", async (installed, status) => {
    const { adapter, execFileText } = harness({ installed });

    const auth = await adapter.inspectAuth(OPTIONS);

    expect(auth.sources[0]).toEqual({ source: "omp:kimi-code", status });
    expect(execFileText).not.toHaveBeenCalled();
  });
});
