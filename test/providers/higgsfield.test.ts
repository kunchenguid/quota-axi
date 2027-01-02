import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withQuotaSemantics } from "../../src/interpretation.js";
import {
  createHiggsfieldAdapter,
  normalizeHiggsfieldQuota,
} from "../../src/providers/higgsfield.js";
import { renderQuotaToon } from "../../src/render.js";
import { SELECTION_SCALAR_KEY, type ProviderQuota } from "../../src/types.js";

const OPTIONS = { allowKeychainPrompt: false, refreshCredentials: false };
const GENERATED_AT = "2026-09-21T12:00:00.000Z";
const originalPath = process.env.PATH;
let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "quota-axi-higgsfield-"));
});

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  rmSync(tempDir, { recursive: true, force: true });
});

describe("Higgsfield CLI quota provider", () => {
  it("runs the read-only status, transactions, and list commands", async () => {
    const argsFile = join(tempDir, "args");
    installMockHiggsfield(argsFile);
    process.env.PATH = tempDir;

    const report = await createHiggsfieldAdapter().fetchQuota(OPTIONS);

    const recorded = recordedArgs(argsFile);
    expect(recorded[0]).toEqual(["account", "status", "--json"]);
    expect(recorded.slice(1)).toEqual(
      expect.arrayContaining([
        ["account", "transactions", "--json", "--size", "100"],
        ["generate", "list", "--json", "--size", "20"],
      ]),
    );
    expect(recorded).toHaveLength(3);
    expect(report).toMatchObject({
      provider: "higgsfield",
      label: "Higgsfield",
      source: "cli",
      plan: "ultra",
      credits: { remaining: 5992, unit: "credits" },
      jobs: { sampled: 4, completed: 2, failed: 1, other: 1 },
      state: {
        status: "fresh",
        stale: false,
        authStatus: "usable",
        sourcesTried: [
          "higgsfield-cli",
          "higgsfield-transactions",
          "higgsfield-jobs",
        ],
      },
      attempts: [
        { source: "higgsfield-cli", status: "success" },
        { source: "higgsfield-transactions", status: "success" },
        { source: "higgsfield-jobs", status: "success" },
      ],
    });
    expect(report.windows).toEqual([
      {
        id: "credits",
        label: "credits",
        kind: "credits",
        percentUsed: (8 / 6000) * 100,
        percentRemaining: (5992 / 6000) * 100,
        startsAt: "2026-08-25T12:23:04.620Z",
      },
    ]);
    expect(report.account).toBeUndefined();
    expect(JSON.stringify(report)).not.toMatch(/@|auth token|prompt|http/i);
  });

  it("never invokes higgsfield auth", async () => {
    const commands: string[][] = [];
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        commands.push([...args]);
        if (args.includes("auth")) {
          throw new Error("auth must not run");
        }
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("fresh");
    expect(commands.some((args) => args.includes("auth"))).toBe(false);
  });

  it("ignores status email and does not publish it", () => {
    const normalized = normalizeHiggsfieldQuota({
      status: {
        credits: 10,
        subscription_plan_type: "ultra",
        email: "user@example.test",
      },
    });
    expect(normalized).toEqual({
      plan: "ultra",
      credits: { remaining: 10, unit: "credits" },
      windows: [],
    });
    expect(JSON.stringify(normalized)).not.toContain("@");
  });

  it("omits the credits window when no subscription grant is present", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5992, subscription_plan_type: "ultra" },
        transactions: { items: [{ action: "spend", credits: -2 }] },
      }),
    ).toEqual({
      plan: "ultra",
      credits: { remaining: 5992, unit: "credits" },
      windows: [],
    });
  });

  it("omits a grant that is smaller than remaining instead of inventing a percentage", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 500, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "grant",
              created_at: "2026-08-25T12:23:04.620Z",
              credits: 100,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([]);
  });

  it("omits the credits window when the first page shows other credit inflows", async () => {
    const argsFile = join(tempDir, "args");
    installMockHiggsfield(argsFile, {
      status: JSON.stringify({
        credits: 3500,
        subscription_plan_type: "ultra",
      }),
      transactions: readFixture("transactions-grant-purchase.json"),
    });
    process.env.PATH = tempDir;

    const report = await createHiggsfieldAdapter().fetchQuota(OPTIONS);

    expect(report.credits).toEqual({ remaining: 3500, unit: "credits" });
    expect(report.windows).toEqual([]);
    expect(report.state.status).toBe("fresh");
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      { source: "higgsfield-transactions", status: "success" },
      { source: "higgsfield-jobs", status: "success" },
    ]);
  });

  it("omits the credits window when a previous cycle grant is also on the page", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 3000, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -100,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-09-01T00:00:00.000Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
            {
              action: "grant",
              created_at: "2026-08-01T00:00:00.000Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([]);
  });

  it("omits the credits window when the balance carries residue the page cannot explain", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5900, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-01T00:00:00.000Z",
              credits: -4100,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-08-25T12:23:04.620Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([]);
  });

  it("reconciles the balance against only the entries newer than the grant", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5950, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -50,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-08-25T12:23:04.620Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
            {
              action: "spend",
              created_at: "2026-07-10T00:00:00.000Z",
              credits: -300,
              display_name: "Example Image Model",
            },
          ],
        },
      }).windows,
    ).toEqual([
      {
        id: "credits",
        label: "credits",
        kind: "credits",
        percentUsed: (50 / 6000) * 100,
        percentRemaining: (5950 / 6000) * 100,
        startsAt: "2026-08-25T12:23:04.620Z",
      },
    ]);
  });

  it("publishes a credits window when remaining matches grant plus newer entries within float slack", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5999.8, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-21T00:00:00.000Z",
              credits: -0.1,
              display_name: "Example Image Model",
            },
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -0.1,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-08-25T12:23:04.620Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([
      {
        id: "credits",
        label: "credits",
        kind: "credits",
        percentUsed: ((6000 - 5999.8) / 6000) * 100,
        percentRemaining: (5999.8 / 6000) * 100,
        startsAt: "2026-08-25T12:23:04.620Z",
      },
    ]);
  });

  it("publishes a credits window for a fractional grant/remaining pair at vendor credit precision", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 67.17, subscription_plan_type: "pro" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -33.333,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-09-01T00:00:00.000Z",
              credits: 100.5,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([
      {
        id: "credits",
        label: "credits",
        kind: "credits",
        percentUsed: ((100.5 - 67.17) / 100.5) * 100,
        percentRemaining: (67.17 / 100.5) * 100,
        startsAt: "2026-09-01T00:00:00.000Z",
      },
    ]);
  });

  it("omits the window when a fractional pair disagrees beyond vendor credit precision", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 67.15, subscription_plan_type: "pro" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -33.333,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-09-01T00:00:00.000Z",
              credits: 100.5,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([]);
  });

  it("still omits the window when remaining disagrees with grant plus newer entries by a real credit gap", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5999.7, subscription_plan_type: "ultra" },
        transactions: {
          items: [
            {
              action: "spend",
              created_at: "2026-09-21T00:00:00.000Z",
              credits: -0.1,
              display_name: "Example Image Model",
            },
            {
              action: "spend",
              created_at: "2026-09-20T00:00:00.000Z",
              credits: -0.1,
              display_name: "Example Image Model",
            },
            {
              action: "grant",
              created_at: "2026-08-25T12:23:04.620Z",
              credits: 6000,
              display_name: "Subscription Credits",
            },
          ],
        },
      }).windows,
    ).toEqual([]);
  });

  it("does not hardcode an Ultra 6000 cap from the plan name", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 5992, subscription_plan_type: "ultra" },
      }).windows,
    ).toEqual([]);
  });

  it("keeps remaining credits when auxiliary CLI commands fail", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        throw new Error("auxiliary unavailable");
      },
    }).fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "cli",
      plan: "ultra",
      credits: { remaining: 5992, unit: "credits" },
      windows: [],
      state: { status: "fresh", authStatus: "usable" },
      attempts: [
        { source: "higgsfield-cli", status: "success" },
        {
          source: "higgsfield-transactions",
          status: "failed",
          error: "higgsfield_transactions_failed: auxiliary unavailable",
        },
        {
          source: "higgsfield-jobs",
          status: "failed",
          error: "higgsfield_jobs_failed: auxiliary unavailable",
        },
      ],
    });
    expect(report.jobs).toBeUndefined();
  });

  it("names a failed transactions read in default TOON attention", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          throw new Error("auxiliary unavailable");
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    const withSemantics = withQuotaSemantics(report, GENERATED_AT);
    expect(withSemantics.state.degradedSources).toEqual([
      {
        source: "higgsfield-transactions",
        error: "higgsfield_transactions_failed: auxiliary unavailable",
      },
    ]);
    const toon = renderQuotaToon(
      {
        generatedAt: GENERATED_AT,
        schemaVersion: 5,
        providers: [withSemantics],
      },
      "quota-axi",
      false,
    );
    expect(toon).toContain(
      'higgsfield,all,degraded_source,"higgsfield-transactions · ' +
        'higgsfield_transactions_failed: auxiliary unavailable",none',
    );
  });

  it("names malformed transactions JSON instead of omitting it silently", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return "<html>gateway error</html>";
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("fresh");
    expect(report.windows).toEqual([]);
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      {
        source: "higgsfield-transactions",
        status: "failed",
        error: "higgsfield_transactions_malformed_json",
      },
      { source: "higgsfield-jobs", status: "success" },
    ]);
  });

  it("names a failed jobs read in default TOON attention", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        throw new Error("auxiliary unavailable");
      },
    }).fetchQuota(OPTIONS);

    const withSemantics = withQuotaSemantics(report, GENERATED_AT);
    expect(withSemantics.state.degradedSources).toEqual([
      {
        source: "higgsfield-jobs",
        error: "higgsfield_jobs_failed: auxiliary unavailable",
      },
    ]);
    const toon = renderQuotaToon(
      {
        generatedAt: GENERATED_AT,
        schemaVersion: 5,
        providers: [withSemantics],
      },
      "quota-axi",
      false,
    );
    expect(toon).toContain(
      'higgsfield,all,degraded_source,"higgsfield-jobs · ' +
        'higgsfield_jobs_failed: auxiliary unavailable",none',
    );
  });

  it("names malformed jobs JSON instead of omitting it silently", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        return "<html>gateway error</html>";
      },
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("fresh");
    expect(report.jobs).toBeUndefined();
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      { source: "higgsfield-transactions", status: "success" },
      {
        source: "higgsfield-jobs",
        status: "failed",
        error: "higgsfield_jobs_malformed_json",
      },
    ]);
  });

  it("names a transactions payload with an unrecognized container", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          const page = JSON.parse(readFixture("transactions.json")) as {
            items: unknown[];
          };
          return JSON.stringify({ transactions: page.items });
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("fresh");
    expect(report.windows).toEqual([]);
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      {
        source: "higgsfield-transactions",
        status: "failed",
        error: "higgsfield_transactions_malformed_json",
      },
      { source: "higgsfield-jobs", status: "success" },
    ]);
    const withSemantics = withQuotaSemantics(report, GENERATED_AT);
    expect(withSemantics.state.degradedSources).toEqual([
      {
        source: "higgsfield-transactions",
        error: "higgsfield_transactions_malformed_json",
      },
    ]);
  });

  it("names a transactions payload whose entries lost the grant fields", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return JSON.stringify({
            items: [{ action: "grant", credits: 6000 }],
          });
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.windows).toEqual([]);
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      {
        source: "higgsfield-transactions",
        status: "failed",
        error: "higgsfield_transactions_malformed_json",
      },
      { source: "higgsfield-jobs", status: "success" },
    ]);
  });

  it("names a transactions payload whose created_at is not a parseable date", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions-bad-date.json");
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.windows).toEqual([]);
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      {
        source: "higgsfield-transactions",
        status: "failed",
        error: "higgsfield_transactions_malformed_json",
      },
      { source: "higgsfield-jobs", status: "success" },
    ]);
    const withSemantics = withQuotaSemantics(report, GENERATED_AT);
    expect(withSemantics.state.degradedSources).toEqual([
      {
        source: "higgsfield-transactions",
        error: "higgsfield_transactions_malformed_json",
      },
    ]);
  });

  it("names a jobs payload with an unrecognized container", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        return JSON.stringify({ records: [{ status: "completed" }] });
      },
    }).fetchQuota(OPTIONS);

    expect(report.jobs).toBeUndefined();
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      { source: "higgsfield-transactions", status: "success" },
      {
        source: "higgsfield-jobs",
        status: "failed",
        error: "higgsfield_jobs_malformed_json",
      },
    ]);
  });

  it("names a jobs payload whose records lost the status field", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        return JSON.stringify([{ state: "completed" }, { state: "failed" }]);
      },
    }).fetchQuota(OPTIONS);

    expect(report.jobs).toBeUndefined();
    expect(report.attempts).toEqual([
      { source: "higgsfield-cli", status: "success" },
      { source: "higgsfield-transactions", status: "success" },
      {
        source: "higgsfield-jobs",
        status: "failed",
        error: "higgsfield_jobs_malformed_json",
      },
    ]);
  });

  it("runs auxiliary CLI commands concurrently", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 20));
        inFlight -= 1;
        if (args[0] === "account" && args[1] === "transactions") {
          return readFixture("transactions.json");
        }
        return readFixture("jobs.json");
      },
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("fresh");
    expect(maxInFlight).toBe(2);
  });

  it("does not read auth or rate-limit keywords out of wrapped CLI stderr", async () => {
    const fetchWithError = async (message: string) =>
      createHiggsfieldAdapter({
        findCommandPath: async () => "/mock/higgsfield",
        execFileText: async () => {
          throw new Error(message);
        },
      }).fetchQuota(OPTIONS);

    const missingArg = await fetchWithError(
      "Error: required argument '--output' missing",
    );
    expect(missingArg.state.status).toBe("error");
    expect(missingArg.state.error).toBe(
      "higgsfield_status_failed: Error: required argument '--output' missing",
    );

    const vendorRateLimit = await fetchWithError(
      "rate limit reached, retry later",
    );
    expect(vendorRateLimit.state.status).toBe("error");
    expect(vendorRateLimit.state.error).toBe(
      "higgsfield_status_failed: rate limit reached, retry later",
    );
  });

  it("redacts emails and credentials from CLI errors on every report path", async () => {
    const leaky =
      "\u001b[31mrequest failed\u001b[0m for jane.doe@example.com " +
      "token=abc123secret Authorization: Bearer sk_live_9f8e7d6c " +
      "api_key: 'k-1' eyJhbGciOiJIUzI1NiJ9abcdefghijklmnopqrstuvwxyz0123";
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async (_command, args) => {
        if (args[0] === "account" && args[1] === "status") {
          return readFixture("status.json");
        }
        throw new Error(leaky);
      },
    }).fetchQuota(OPTIONS);
    const toon = renderQuotaToon(
      {
        generatedAt: GENERATED_AT,
        schemaVersion: 5,
        providers: [withQuotaSemantics(report, GENERATED_AT)],
      },
      "quota-axi",
      false,
    );
    const statusReport = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async () => {
        throw new Error(leaky);
      },
    }).fetchQuota(OPTIONS);

    for (const text of [toon, String(statusReport.state.error)]) {
      expect(text).toContain("request failed for [redacted-email]");
      for (const secret of [
        "jane.doe@example.com",
        "abc123secret",
        "sk_live_9f8e7d6c",
        "k-1",
        "eyJhbGciOiJIUzI1NiJ9",
        "\u001b",
      ]) {
        expect(text).not.toContain(secret);
      }
    }
    expect(toon).toContain("higgsfield_transactions_failed: request failed");
    expect(statusReport.state.error).toMatch(
      /^higgsfield_status_failed: request failed/,
    );
  });

  it("rolls up job statuses including unknown values as other", () => {
    expect(
      normalizeHiggsfieldQuota({
        status: { credits: 1, subscription_plan_type: "ultra" },
        jobs: [
          { status: "completed" },
          { status: "FAILED" },
          { status: "queued" },
        ],
      }).jobs,
    ).toEqual({ sampled: 3, completed: 1, failed: 1, other: 1 });
  });

  it("reports malformed status JSON instead of inventing quota", async () => {
    const argsFile = join(tempDir, "args");
    installMockHiggsfield(argsFile, {
      status: JSON.stringify({ unexpected: true }),
    });
    process.env.PATH = tempDir;
    const report = await createHiggsfieldAdapter().fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "unavailable",
      windows: [],
      state: { status: "error", error: "higgsfield_status_malformed_json" },
    });
  });

  it("classifies a sign-in CLI failure as auth_required", async () => {
    const report = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText: async () => {
        throw new Error("not logged in");
      },
    }).fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      state: {
        status: "auth_required",
        error: "higgsfield_sign_in_required",
      },
      attempts: [
        {
          source: "higgsfield-cli",
          status: "failed",
          error: "higgsfield_sign_in_required",
        },
      ],
    });
  });

  it("reports unavailable when the CLI is missing", async () => {
    process.env.PATH = tempDir;
    const report = await createHiggsfieldAdapter().fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      source: "unavailable",
      windows: [],
      state: { status: "unavailable", error: "higgsfield_cli_unavailable" },
      attempts: [
        {
          source: "higgsfield-cli",
          status: "skipped",
          error: "higgsfield_cli_unavailable",
        },
      ],
    });
  });

  it("inspects auth as the CLI path without running quota commands", async () => {
    const execFileText = async (): Promise<string> => {
      throw new Error("inspectAuth must not probe quota");
    };
    const present = await createHiggsfieldAdapter({
      findCommandPath: async () => "/mock/higgsfield",
      execFileText,
    }).inspectAuth(OPTIONS);
    const missing = await createHiggsfieldAdapter({
      findCommandPath: async () => undefined,
      execFileText,
    }).inspectAuth(OPTIONS);

    expect(present).toEqual({
      provider: "higgsfield",
      sources: [{ source: "higgsfield-cli", status: "available" }],
    });
    expect(missing).toEqual({
      provider: "higgsfield",
      sources: [{ source: "higgsfield-cli", status: "missing" }],
    });
  });

  it("bounds included_credits and names jobs in default TOON", () => {
    const report = withQuotaSemantics(
      {
        provider: "higgsfield",
        label: "Higgsfield",
        source: "cli",
        plan: "ultra",
        windows: [
          {
            id: "credits",
            label: "credits",
            kind: "credits",
            percentUsed: (8 / 6000) * 100,
            percentRemaining: (5992 / 6000) * 100,
          },
        ],
        credits: { remaining: 5992, unit: "credits" },
        jobs: { sampled: 20, completed: 20, failed: 0, other: 0 },
        state: {
          status: "fresh",
          stale: false,
          authStatus: "usable",
          sourcesTried: ["higgsfield-cli"],
        },
      } satisfies ProviderQuota,
      GENERATED_AT,
    );

    expect(report.quotaSemantics?.effectiveAvailability).toEqual([
      expect.objectContaining({
        scope: "included_credits",
        status: "known",
        effectivePercentRemaining: (5992 / 6000) * 100,
        boundedBy: ["credits"],
      }),
    ]);
    const toon = renderQuotaToon(
      {
        generatedAt: GENERATED_AT,
        schemaVersion: 5,
        providers: [report],
      },
      "quota-axi",
      false,
    );
    expect(toon).toContain("higgsfield,included_credits,");
    expect(toon).toContain(
      "higgsfield,all,jobs,sampled 20 · completed 20 · failed 0 · other 0,none",
    );
  });

  it("bounds resetless credits at included_credits without inventing a model lane", () => {
    const interpret = (percentRemaining: number, percentUsed: number) =>
      withQuotaSemantics(
        {
          provider: "higgsfield",
          label: "Higgsfield",
          source: "cli",
          plan: "ultra",
          windows: [
            {
              id: "credits",
              label: "credits",
              kind: "credits",
              percentUsed,
              percentRemaining,
              startsAt: "2026-08-25T12:23:04.620Z",
            },
          ],
          credits: {
            remaining: (percentRemaining / 100) * 6000,
            unit: "credits",
          },
          state: {
            status: "fresh",
            stale: false,
            authStatus: "usable",
            sourcesTried: ["higgsfield-cli"],
          },
        } satisfies ProviderQuota,
        GENERATED_AT,
      );

    expect(
      interpret(100, 0).quotaSemantics?.effectiveAvailability?.[0],
    ).toMatchObject({
      scope: "included_credits",
      status: "known",
      effectivePercentRemaining: 100,
      boundedBy: ["credits"],
      selection: { status: "known", [SELECTION_SCALAR_KEY]: 1 },
      runway: { status: "through_reset", projectionConfidence: "early" },
    });

    expect(
      interpret(50, 50).quotaSemantics?.effectiveAvailability?.[0],
    ).toMatchObject({
      scope: "included_credits",
      status: "known",
      effectivePercentRemaining: 50,
      runway: { status: "unknown", unmeasurableWindowIds: ["credits"] },
    });

    expect(
      interpret(0, 100).quotaSemantics?.effectiveAvailability?.[0],
    ).toMatchObject({
      scope: "included_credits",
      status: "known",
      effectivePercentRemaining: 0,
      boundedBy: ["credits"],
      runway: {
        status: "exhausted_now",
        usableRunwaySeconds: 0,
        limitingWindowId: "credits",
      },
    });
  });
});

function readFixture(name: string): string {
  return readFileSync(
    join(process.cwd(), "test/fixtures/higgsfield", name),
    "utf8",
  );
}

function recordedArgs(argsFile: string): string[][] {
  return readFileSync(argsFile, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "));
}

function installMockHiggsfield(
  argsFile: string,
  outputs: {
    status?: string;
    transactions?: string;
    jobs?: string;
  } = {},
): void {
  const script = join(tempDir, "higgsfield");
  const shellQuote = (value: string): string =>
    `'${value.replaceAll("'", "'\\''")}'`;
  const status = outputs.status ?? readFixture("status.json");
  const transactions = outputs.transactions ?? readFixture("transactions.json");
  const jobs = outputs.jobs ?? readFixture("jobs.json");
  writeFileSync(
    script,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> ${shellQuote(argsFile)}`,
      'case " $* " in',
      '  *" auth "*) echo "auth must not run" >&2; exit 9 ;;',
      "esac",
      'if [ "$1" = "account" ] && [ "$2" = "status" ]; then printf "%s" ' +
        shellQuote(status) +
        "; exit 0; fi",
      'if [ "$1" = "account" ] && [ "$2" = "transactions" ]; then printf "%s" ' +
        shellQuote(transactions) +
        "; exit 0; fi",
      'if [ "$1" = "generate" ] && [ "$2" = "list" ]; then printf "%s" ' +
        shellQuote(jobs) +
        "; exit 0; fi",
      "exit 8",
      "",
    ].join("\n"),
  );
  chmodSync(script, 0o755);
}
