import { spawnSync } from "node:child_process";
import {
  chmodSync,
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
let temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

function remoteReport(plan: string, percentRemaining: number): string {
  return JSON.stringify({
    generatedAt: "2026-12-05T00:00:00.000Z",
    schemaVersion: 5,
    providers: [
      {
        provider: "zai",
        plan,
        account: { email: "me@example.com" },
        windows: [
          {
            id: "weekly",
            label: "week",
            kind: "weekly",
            resetsAt: "2030-01-01T00:00:00.000Z",
            percentRemaining,
          },
        ],
        state: { status: "fresh", stale: false },
        accountKeys: ["default"],
        quotaSemantics: {
          status: "known",
          effectiveAvailability: [
            {
              scope: "all_models",
              status: "known",
              effectivePercentRemaining: percentRemaining,
              boundedBy: ["weekly"],
              limitingWindowIds: ["weekly"],
            },
          ],
        },
      },
      {
        provider: "cursor",
        windows: [],
        state: { status: "auth_required", stale: false },
        accountKeys: ["default"],
        notSetUp: true,
      },
    ],
  });
}

/**
 * Runs the built CLI with a stand-in `ssh` first on PATH, so the whole path is
 * real except the network: config file, command line, spawn, parse, merge,
 * render. The stand-in answers by target and records what it was asked.
 */
function builtCli(): {
  run: (
    flags: string[],
    config?: unknown,
    env?: Record<string, string>,
  ) => { status: number | null; stdout: string; stderr: string };
  sshLog: () => string[];
} {
  const root = mkdtempSync(join(tmpdir(), "quota-axi-remote-cli-"));
  temporaryDirectories.push(root);
  const home = join(root, "home");
  const bin = join(root, "bin");
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(bin);
  writeFileSync(join(root, "desktop.json"), remoteReport("Pro Plan", 62));
  writeFileSync(
    join(bin, "ssh"),
    `#!/bin/sh
echo "$@" >> "${join(root, "ssh.log")}"
for argument in "$@"; do target=$command; command=$argument; done
case "$target" in
  desktop) cat "${join(root, "desktop.json")}" ;;
  server) echo "ssh: connect to host server port 22: Connection refused" >&2; exit 255 ;;
  *) echo "unexpected target $target" >&2; exit 2 ;;
esac
`,
  );
  chmodSync(join(bin, "ssh"), 0o755);

  return {
    sshLog: () => {
      try {
        return readFileSync(join(root, "ssh.log"), "utf8")
          .split("\n")
          .filter(Boolean);
      } catch {
        return [];
      }
    },
    run: (flags, config, env = {}) => {
      const configHome = join(root, "config");
      rmSync(configHome, { recursive: true, force: true });
      if (config !== undefined) {
        mkdirSync(join(configHome, "quota-axi"), { recursive: true });
        writeFileSync(
          join(configHome, "quota-axi", "config.json"),
          JSON.stringify(config),
        );
      }
      const result = spawnSync(
        process.execPath,
        [BUILT_CLI_ENTRYPOINT, "--provider", "zai", ...flags],
        {
          encoding: "utf8",
          timeout: 20_000,
          env: {
            HOME: home,
            XDG_CACHE_HOME: join(root, "cache"),
            XDG_CONFIG_HOME: configHome,
            PATH: `${bin}:${process.env.PATH ?? ""}`,
            TZ: "UTC",
            ...env,
          },
        },
      );
      if (result.error) throw result.error;
      return {
        status: result.status,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    },
  };
}

const REMOTES = {
  localLabel: "Laptop",
  remotes: [
    { label: "Desktop", ssh: "desktop" },
    { label: "Server", ssh: "server" },
  ],
};

describe("multi-device report", () => {
  it("stays local-only, with no device field and no ssh, when no remotes are configured", () => {
    const cli = builtCli();
    const toon = cli.run([]);
    const json = cli.run(["--json"]);
    const tui = cli.run(["--tui", "--once"]);

    for (const result of [toon, json, tui]) {
      expect(result.stdout).not.toMatch(/device|Desktop|offline/i);
    }
    expect(cli.sshLog()).toEqual([]);
    // Unusable settings keep it local-only too.
    const stamp = (text: string): string =>
      text.replace(/generatedAt: "[^"]+"/, "generatedAt: T");
    for (const config of [{ remotes: "desktop" }, { remotes: [] }]) {
      expect(stamp(cli.run([], config).stdout)).toBe(stamp(toon.stdout));
    }
    expect(cli.sshLog()).toEqual([]);
  }, 60_000);

  it("adds a device to every TOON row and names an offline device", () => {
    const cli = builtCli();
    const result = cli.run([], REMOTES);

    expect(result.stdout).toMatch(/quota\[1\]\{provider,device,scope,/);
    expect(result.stdout).toMatch(/\n\s+zai,Desktop,all_models,62,/);
    // The local device answered too, and the offline one is one clear row.
    expect(result.stdout).toMatch(/zai,Laptop,all,/);
    expect(result.stdout).toMatch(
      /device,Server,all,device_offline,"?ssh: connect to host server port 22: Connection refused"?,none/,
    );
  }, 30_000);

  it("keeps device and per-device status in --json", () => {
    const cli = builtCli();
    const report = JSON.parse(cli.run(["--json"], REMOTES).stdout) as {
      providers: { provider: string; device: string; notSetUp?: true }[];
      devices: { device: string; status: string; error?: string }[];
    };

    expect(report.providers.map((p) => [p.provider, p.device])).toEqual([
      ["zai", "Laptop"],
      ["zai", "Desktop"],
      ["cursor", "Desktop"],
    ]);
    expect(JSON.stringify(report)).not.toMatch(/me@|accountLabel/);
    expect(report.devices).toEqual([
      { device: "Laptop", status: "ok" },
      { device: "Desktop", status: "ok" },
      {
        device: "Server",
        status: "offline",
        error: "ssh: connect to host server port 22: Connection refused",
      },
    ]);
  }, 30_000);

  it("draws a device-tagged card per device and one offline card in --tui", () => {
    const cli = builtCli();
    const result = cli.run(["--tui", "--once"], REMOTES);

    expect(result.stdout).toMatch(/╭─ ● zai · me@ · Desktop ─+ Pro Plan/);
    expect(result.stdout).toMatch(/╭─ ○ zai · Laptop ─+/);
    expect(result.stdout).toMatch(/╭─ ○ Server ─+ device offline/);
    // The reason wraps inside the card, beside the other column.
    // The reason wraps inside the card.
    expect(result.stdout).toContain("ssh: connect to host server port");
    expect(result.stdout).toMatch(/Connection refused/);
    expect(result.stdout).toMatch(
      /1 live · 0 stale · 1 needs attention · 2 not set up/,
    );
  }, 30_000);

  it("asks each remote only for its own quota JSON, non-interactively", () => {
    const cli = builtCli();
    cli.run(["--no-credential-refresh", "--max-age", "90s"], REMOTES);
    const log = cli.sshLog().sort();

    expect(log).toHaveLength(2);
    for (const line of log) {
      expect(line).toContain("BatchMode=yes");
      expect(line).toContain("ConnectTimeout=5");
      expect(line).toContain(
        "env QUOTA_AXI_REMOTES=off QUOTA_AXI_ACCOUNT_LABELS=1 quota-axi --json --full --provider zai --no-credential-refresh --max-age 90s",
      );
      expect(line).not.toMatch(/token|auth\.json|credentials|cat |scp|rsync/i);
    }
    expect(log[0]).toMatch(/-- desktop env /);
    expect(log[1]).toMatch(/-- server env /);
  }, 30_000);

  it("is switched off by QUOTA_AXI_REMOTES=off", () => {
    const cli = builtCli();
    const off = cli.run([], REMOTES, { QUOTA_AXI_REMOTES: "off" });

    expect(off.stdout).not.toMatch(/device|Desktop/i);
    expect(cli.sshLog()).toEqual([]);
  }, 30_000);

  it("does not change the exit code a remote's failure could otherwise affect", () => {
    const cli = builtCli();
    const alone = cli.run([]);
    const merged = cli.run([], REMOTES);

    expect(merged.status).toBe(alone.status);
  }, 30_000);
});
