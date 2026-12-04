import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BUILT_CLI_ENTRYPOINT = resolve("dist/bin/quota-axi.js");
const FIXED_NOW = Date.parse("2026-08-07T00:00:00.000Z");
let temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

/**
 * Runs the built CLI against a stubbed Devin `GetUserStatus` response with a
 * frozen clock, so two runs that differ only in the user config file can be
 * compared byte for byte. `config` is that file's contents; left out, no file
 * exists.
 */
function builtCli(): {
  run: (
    flags: string[],
    config?: string,
  ) => { status: number | null; stdout: string; stderr: string; cache: string };
} {
  const root = mkdtempSync(join(tmpdir(), "quota-axi-tui-show-"));
  temporaryDirectories.push(root);
  const home = join(root, "home");
  mkdirSync(home, { mode: 0o700 });
  const clock = join(root, "fixed-clock.mjs");
  writeFileSync(
    clock,
    `const RealDate = Date;
const FIXED_NOW = ${FIXED_NOW};
class FixedDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(FIXED_NOW);
    else super(...args);
  }
  static now() {
    return FIXED_NOW;
  }
}
globalThis.Date = FixedDate;
`,
  );
  // One weekly included-quota window at 30% used, resetting in two days. No
  // request reaches a vendor: anything but the user-status read throws, so a
  // run that asks for something else fails instead of reading a live key.
  const quota = join(root, "devin-user-status.mjs");
  const resetsAt = Math.floor(FIXED_NOW / 1000) + 2 * 86_400;
  writeFileSync(
    quota,
    `globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (
    !url.includes("/exa.seat_management_pb.SeatManagementService/GetUserStatus") ||
    init?.method !== "POST"
  ) {
    throw new Error(\`unexpected request: \${init?.method ?? "GET"} \${url}\`);
  }
  return new Response(
    JSON.stringify({
      planInfo: {
        billingStrategy: "BILLING_STRATEGY_QUOTA",
        hideDailyQuota: true,
      },
      userStatus: {
        planStatus: {
          weeklyQuotaRemainingPercent: 70,
          weeklyQuotaResetAtUnix: ${resetsAt},
        },
      },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
};
`,
  );

  let runs = 0;
  return {
    run: (flags, config) => {
      // Every run starts from its own empty cache, so no run reads another's.
      const run = runs++;
      const cacheHome = join(root, `cache-${run}`);
      mkdirSync(cacheHome, { mode: 0o700 });
      // One config path for every run: it is part of the credential
      // selection a cached reading is stamped with, so only the file differs.
      const configHome = join(root, "config");
      rmSync(configHome, { recursive: true, force: true });
      if (config !== undefined) {
        mkdirSync(join(configHome, "quota-axi"), { recursive: true });
        writeFileSync(join(configHome, "quota-axi", "config.json"), config);
      }
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          pathToFileURL(clock).href,
          "--import",
          pathToFileURL(quota).href,
          BUILT_CLI_ENTRYPOINT,
          "--provider",
          "devin",
          ...flags,
        ],
        {
          encoding: "utf8",
          timeout: 10_000,
          env: {
            HOME: home,
            XDG_CACHE_HOME: cacheHome,
            XDG_CONFIG_HOME: configHome,
            WINDSURF_API_KEY: "synthetic-devin-key-731",
            PATH: process.env.PATH ?? "",
            TZ: "UTC",
          },
        },
      );
      if (result.error) throw result.error;
      let cache = "";
      try {
        cache = readFileSync(
          join(cacheHome, "quota-axi", "quotas.json"),
          "utf8",
        );
      } catch {
        // A run that writes no cache compares as empty.
      }
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
        cache,
      };
    },
  };
}

const USED = '{"tui":{"show":"used"}}';
const REMAINING = '{"tui":{"show":"remaining"}}';

describe("--tui direction preference and agent output", () => {
  it("leaves TOON, JSON, and the cache byte-identical whatever it is set to", () => {
    const cli = builtCli();
    for (const flags of [[], ["--full"], ["--json"], ["--json", "--full"]]) {
      const baseline = cli.run(flags);
      expect(baseline.status, baseline.stderr).toBe(0);
      expect(baseline.stdout).toContain("devin");
      expect(baseline.cache).not.toBe("");
      // `used` flips the TUI; no config file, `remaining`, and an ignored
      // value keep it. None of them may reach an agent-facing surface.
      for (const config of [USED, REMAINING, '{"tui":{"show":"left"}}']) {
        expect(cli.run(flags, config), `${flags.join(" ")} ${config}`).toEqual(
          baseline,
        );
      }
    }
  }, 60_000);

  it("flips only the --tui report", () => {
    const cli = builtCli();
    const remaining = cli.run(["--tui", "--once"]);
    expect(cli.run(["--tui", "--once"], REMAINING)).toEqual(remaining);
    const used = cli.run(["--tui", "--once"], USED);
    expect(remaining.status, remaining.stderr).toBe(0);
    expect(used.status, used.stderr).toBe(0);
    expect(remaining.stdout).toMatch(
      /│ {3}70% week · included quota +on pace ✓/,
    );
    expect(remaining.stdout).toMatch(/│ {3}week +[━╸┃─]+ +70% +2d 0h/);
    expect(used.stdout).toMatch(/│ {3}30% used · week +on pace ✓/);
    expect(used.stdout).toMatch(/│ {3}week +[━╸┃─]+ +30% +2d 0h/);
    expect(used.cache).toBe(remaining.cache);
  }, 30_000);

  it("keeps the default --tui view for a value it does not recognize", () => {
    const cli = builtCli();
    const remaining = cli.run(["--tui", "--once"]);
    for (const config of ['{"tui":{"show":"Used"}}', "not json"]) {
      expect(cli.run(["--tui", "--once"], config), config).toEqual(remaining);
    }
  }, 30_000);
});
