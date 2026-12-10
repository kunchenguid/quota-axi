import {
  chmodSync,
  existsSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readCachedKimiProvider,
  writeCachedProviders,
} from "../../src/cache.js";
import type {
  DelegatedRefreshRun,
  RefreshDelegate,
} from "../../src/providers/delegated-refresh.js";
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
  run?: DelegatedRefreshRun;
  installed?: boolean;
  piKey?: string;
  fetchImplementation?: typeof globalThis.fetch;
  /** A real synthetic executable, run by the real delegate runner. */
  stub?: { path: string; waitBudgetMs: number };
}) {
  const runDelegate = vi.fn(
    async (delegate: RefreshDelegate): Promise<DelegatedRefreshRun> => {
      if (options.run) return options.run;
      const output = await (options.output ?? (async () => usage(LIMITS)))();
      writeSync(delegate.stdoutFd!, output);
      return { status: "ran", exitCode: 0 };
    },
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
  const fetch =
    options.fetchImplementation ??
    vi.fn(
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
        options.installed === false
          ? undefined
          : (options.stub?.path ?? "/synthetic/bin/omp"),
      ...(options.stub
        ? { waitBudgetMs: options.stub.waitBudgetMs }
        : { runDelegate }),
      now: () => NOW,
    }),
  });
  return {
    adapter,
    runDelegate,
    broker,
    fetch,
    readCachedProvider,
    deleteCachedProvider,
  };
}

describe("Kimi quota through omp", () => {
  it("answers first, with the existing Kimi window ids", async () => {
    const { adapter, runDelegate, broker, fetch } = harness({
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
    expect(runDelegate.mock.calls[0][0]).toMatchObject({
      command: "/synthetic/bin/omp",
      args: [
        "usage",
        "--json",
        "--redact",
        "--provider",
        "kimi-code",
        "--no-extensions",
      ],
      waitBudgetMs: 15_000,
      env: { OMP_SKIP_SETUP: "1" },
    });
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
        throw new Error("secret@example.com");
      },
    ],
    ["omp_usage_malformed_json", "failed", async () => "not json"],
    ["omp_kimi_usage_invalid", "failed", async () => usage([])],
    [
      "omp_kimi_usage_outdated",
      "failed",
      async () => usage(LIMITS, { fetchedAt: NOW - 3_600_000 }),
    ],
    [
      "omp_kimi_window_expired",
      "failed",
      async () => usage([limit("5h", 0.25, NOW), limit("7d", 0.03)]),
    ],
    ["omp_usage_failed", "failed", async () => "x".repeat(262_145)],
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

  it.each([
    ["a non-zero exit", { status: "ran", exitCode: 1 }],
    ["a spawn failure", { status: "failed", error: "refresh_spawn_failed" }],
  ] as const)("reports %s as a failed read", async (_name, run) => {
    const { adapter } = harness({ run, piKey: "synthetic-key" });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report.attempts?.[0]).toEqual({
      source: "omp:kimi-code",
      status: "failed",
      error: "omp_usage_failed",
    });
    expect(report.source).toBe("api");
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

  it("uses the failed Pi source's own safe cached snapshot after omp fails", async () => {
    const initial = await harness({
      installed: false,
      piKey: "synthetic-key",
    }).adapter.fetchQuota(OPTIONS);
    writeCachedProviders([initial]);

    const { adapter } = harness({
      piKey: "synthetic-key",
      output: async () => {
        throw new Error("omp failed");
      },
      fetchImplementation: async () => {
        throw new Error("network failed");
      },
    });
    const report = await adapter.fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "cache",
      state: { status: "stale", error: "network_unavailable" },
    });
    expect(report.attempts?.map(({ source }) => source)).toEqual([
      "omp:kimi-code",
      "pi:kimi-coding",
    ]);
  });

  it("leaves the verdict to the other sources when omp is not installed", async () => {
    const { adapter, runDelegate } = harness({ installed: false });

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
    expect(runDelegate).not.toHaveBeenCalled();
  });

  it.each([
    [true, "skipped"],
    [false, "missing"],
  ])("lists the source in auth (installed: %s)", async (installed, status) => {
    const { adapter, runDelegate } = harness({ installed });

    const auth = await adapter.inspectAuth(OPTIONS);

    expect(auth.sources[0]).toEqual({ source: "omp:kimi-code", status });
    expect(runDelegate).not.toHaveBeenCalled();
  });
});

// The stubs are shebang scripts, so Windows skips these explicitly.
describe.skipIf(process.platform === "win32")("a real omp process", () => {
  let directory: string | undefined;

  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  function installOmp(body: string): string {
    directory = mkdtempSync(join(tmpdir(), "quota-axi-omp-stub-"));
    const path = join(directory, "omp");
    writeFileSync(path, `#!${process.execPath}\n${body}\n`);
    chmodSync(path, 0o755);
    return path;
  }

  it("has its report read back after it exits", async () => {
    const path = installOmp(
      `process.stdout.write(${JSON.stringify(usage(LIMITS))});`,
    );
    const { adapter } = harness({ stub: { path, waitBudgetMs: 10_000 } });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(report.state.sourcesTried).toEqual(["omp:kimi-code"]);
    expect(report.windows.map((window) => window.id)).toEqual([
      "five_hour",
      "weekly",
    ]);
  });

  it("is left running past the wait and reported as unconfirmed", async () => {
    // omp may be renewing its own sign-in, so the budget bounds only the wait.
    const path = installOmp(`const { writeFileSync } = require("node:fs");
const here = require("node:path").dirname(process.argv[1]);
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => writeFileSync(here + "/signalled", signal));
}
setTimeout(() => {
  process.stdout.write("late report", () => {
    writeFileSync(here + "/finished", "ok");
    process.exit(0);
  });
}, 1500);`);
    const { adapter, deleteCachedProvider } = harness({
      stub: { path, waitBudgetMs: 250 },
    });

    const report = await adapter.fetchQuota(OPTIONS);

    expect(existsSync(join(directory!, "finished"))).toBe(false);
    expect(report.attempts?.[0]).toEqual({
      source: "omp:kimi-code",
      status: "failed",
      error: "omp_usage_unconfirmed",
    });
    expect(report.state.status).not.toBe("auth_required");
    expect(deleteCachedProvider).not.toHaveBeenCalled();

    // It finishes on its own: no signal reached it, and its late write worked.
    await vi.waitFor(
      () => expect(existsSync(join(directory!, "finished"))).toBe(true),
      { timeout: 10_000, interval: 50 },
    );
    expect(existsSync(join(directory!, "signalled"))).toBe(false);
  });
});
