import { spawn, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const BUILT_CLI_ENTRYPOINT = resolve("dist/bin/quota-axi.js");
let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

type Fixture = { env: NodeJS.ProcessEnv; calls: string; agyCalls: string };

/**
 * A synthetic home whose vendors are fake CLIs that count how often they are
 * asked for usage, so the count is the number of vendor usage calls: Alibaba's
 * `bl` and Antigravity's `agy`. They answer after `delayMs`, like a real vendor
 * round trip, and with `failing` they answer with something no reading can
 * use. With `answerAt`, both answer at that epoch millisecond instead, so their
 * readings land at once.
 */
function fixture(delayMs = 0, failing = false, answerAt?: number): Fixture {
  root = mkdtempSync(join(tmpdir(), "quota-axi-fresh-reuse-cli-"));
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  const bin = join(root, "bin");
  mkdirSync(bin);
  const calls = join(root, "usage-calls");
  writeFileSync(calls, "");
  const agyCalls = join(root, "agy-usage-calls");
  writeFileSync(agyCalls, "");
  const delay =
    answerAt === undefined
      ? `${delayMs}`
      : `Math.max(0, ${answerAt} - Date.now())`;
  const resetsAt = new Date(Date.now() + 2 * 86_400 * 1_000).toISOString();
  writeFileSync(
    join(bin, "bl"),
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(calls)}, Date.now() + "\\n");
setTimeout(() => {
  process.stdout.write(${
    failing
      ? '"not a usage payload"'
      : 'JSON.stringify({ planName: "Pro", per1WeekPercentage: 20 })'
  });
}, ${delay});
`,
    { mode: 0o700 },
  );
  writeFileSync(
    join(bin, "agy"),
    `#!${process.execPath}
const { appendFileSync } = require("node:fs");
appendFileSync(${JSON.stringify(agyCalls)}, Date.now() + "\\n");
setTimeout(() => {
  process.stdout.write(${
    failing
      ? '"not a quota summary"'
      : `JSON.stringify({
    command: {
      name: "/quota",
      data: {
        groups: [
          {
            displayName: "Gemini",
            buckets: [
              { bucketId: "weekly", remainingFraction: 0.8, resetTime: ${JSON.stringify(resetsAt)} }
            ]
          }
        ]
      }
    }
  })`
  });
}, ${delay});
`,
    { mode: 0o700 },
  );
  return {
    calls,
    agyCalls,
    env: {
      HOME: home,
      XDG_CACHE_HOME: join(root, "cache"),
      XDG_CONFIG_HOME: join(root, "config"),
      PATH: `${bin}:${process.env.PATH ?? ""}`,
    },
  };
}

const argsFor = (provider: string) => [
  BUILT_CLI_ENTRYPOINT,
  "--provider",
  provider,
  "--json",
];
const ARGS = argsFor("alibaba");

type Reading = { state: { status: string; reused?: true } };

function parseReading(stdout: string): Reading {
  return (JSON.parse(stdout) as { providers: Reading[] }).providers[0]!;
}

/** When each vendor usage call started, in epoch milliseconds */
function callStarts(calls: string): number[] {
  return readFileSync(calls, "utf8").split("\n").filter(Boolean).map(Number);
}

/**
 * The rate-limit burst as a consumer produces it: separate `quota-axi --json`
 * processes back to back, as a dispatcher taking a fresh reading per decision
 * does. Returns the number of vendor usage calls.
 */
function burst(reads: number, env: NodeJS.ProcessEnv = {}): number {
  const { env: base, calls } = fixture();
  for (let read = 0; read < reads; read++) {
    const result = spawnSync(process.execPath, ARGS, {
      encoding: "utf8",
      timeout: 10_000,
      env: { ...base, ...env },
    });
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    const provider = parseReading(result.stdout);
    expect(provider.state.status).toBe("fresh");
    if (read > 0 && env.QUOTA_AXI_MAX_AGE)
      expect(provider.state.reused).toBe(true);
  }
  return callStarts(calls).length;
}

function run(args: string[], env: NodeJS.ProcessEnv): Promise<Reading> {
  return new Promise<Reading>((resolvePromise, reject) => {
    const child = spawn(process.execPath, args, { env });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => {
      if (status === 0) resolvePromise(parseReading(stdout));
      else reject(new Error(`exit ${status}: ${stderr}`));
    });
  });
}

/**
 * `processes` separate reads started together on a cold cache, as parallel
 * dispatch decisions produce. The vendor takes `delayMs` to answer, so every
 * process is waiting on it at once. Returns when each vendor usage call
 * started and each process's reading.
 */
async function concurrent(
  processes: number,
  env: NodeJS.ProcessEnv,
  { delayMs = 1_000, failing = false } = {},
): Promise<{ calls: number[]; readings: Reading[] }> {
  const { env: base, calls } = fixture(delayMs, failing);
  const readings = await Promise.all(
    Array.from(
      { length: processes },
      () =>
        new Promise<Reading>((resolvePromise, reject) => {
          const child = spawn(process.execPath, ARGS, {
            env: { ...base, ...env },
          });
          let stdout = "";
          let stderr = "";
          child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
            stdout += chunk;
          });
          child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
            stderr += chunk;
          });
          child.on("error", reject);
          child.on("close", (status) => {
            if (status === (failing ? 1 : 0))
              resolvePromise(parseReading(stdout));
            else reject(new Error(`exit ${status}: ${stderr}`));
          });
        }),
    ),
  );
  return {
    calls: callStarts(calls),
    readings,
  };
}

describe("fresh reuse through the built CLI", () => {
  it("makes one vendor usage call for eight back-to-back reads with QUOTA_AXI_MAX_AGE=90", () => {
    expect(burst(8, { QUOTA_AXI_MAX_AGE: "90" })).toBe(1);
  }, 60_000);

  it("makes one per read without it, the behavior before reuse", () => {
    expect(burst(8)).toBe(8);
  }, 60_000);

  it("makes one vendor usage call for eight processes started together", async () => {
    const { calls, readings } = await concurrent(8, {
      QUOTA_AXI_MAX_AGE: "90",
    });
    expect(calls).toHaveLength(1);
    expect(readings.every((reading) => reading.state.status === "fresh")).toBe(
      true,
    );
    expect(readings.filter((reading) => !reading.state.reused)).toHaveLength(1);
  }, 60_000);

  it("reads together after a holder whose reading cannot be reused", async () => {
    const delayMs = 1_500;
    const { calls, readings } = await concurrent(
      8,
      { QUOTA_AXI_MAX_AGE: "90" },
      { delayMs, failing: true },
    );
    expect(calls).toHaveLength(8);
    expect(readings.every((reading) => reading.state.status !== "fresh")).toBe(
      true,
    );
    // Taking turns would start each call a vendor round trip after the last
    const waiters = [...calls].sort((a, b) => a - b).slice(1);
    expect(waiters.at(-1)! - waiters[0]!).toBeLessThan(delayMs);
  }, 60_000);

  it("keeps both providers' readings when their leaders write at once", async () => {
    for (let round = 0; round < 5; round++) {
      const { env, calls, agyCalls } = fixture(0, false, Date.now() + 1_500);
      const readings = await Promise.all(
        ["alibaba", "agy"].flatMap((provider) =>
          Array.from({ length: 4 }, () =>
            run(argsFor(provider), { ...env, QUOTA_AXI_MAX_AGE: "90" }),
          ),
        ),
      );
      expect(callStarts(calls)).toHaveLength(1);
      expect(callStarts(agyCalls)).toHaveLength(1);
      expect(readings.filter((reading) => !reading.state.reused)).toHaveLength(
        2,
      );
      rmSync(root!, { recursive: true, force: true });
    }
  }, 120_000);

  it("makes one per process without reuse, where no lock is taken", async () => {
    const { calls } = await concurrent(8, {});
    expect(calls).toHaveLength(8);
  }, 60_000);
});
