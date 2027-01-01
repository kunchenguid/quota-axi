import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { QuotaAxiResponse } from "../src/types.js";

const BUILT_CLI_ENTRYPOINT = resolve("dist/bin/quota-axi.js");
const AS_WINDOWS =
  'data:text/javascript,Object.defineProperty(process,"platform",{value:"win32"})';

// Answers like `codex app-server`, but only when started with its fixed argv.
const APP_SERVER = `
const argv = process.argv.slice(2).join(" ");
if (argv !== "-s read-only -a never app-server") process.exit(64);
const results = {
  "account/read": {
    account: { type: "chatgpt", email: "cli@example.invalid", planType: "plus" },
    requiresOpenaiAuth: true,
  },
  "account/rateLimits/read": {
    rateLimits: {
      limitId: "codex",
      limitName: null,
      primary: { usedPercent: 0, windowDurationMins: 10080 },
      secondary: null,
    },
    rateLimitsByLimitId: {},
  },
};
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method } = JSON.parse(line);
    console.log(JSON.stringify({ id, result: results[method] ?? {} }));
  });
`;

const SIGNED_OUT_APP_SERVER = `
const argv = process.argv.slice(2).join(" ");
if (argv !== "-s read-only -a never app-server") process.exit(64);
const results = {
  "account/read": {
    account: null,
    requiresOpenaiAuth: true,
  },
};
require("node:readline")
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method } = JSON.parse(line);
    console.log(JSON.stringify({ id, result: results[method] ?? {} }));
  });
`;

// Stands in for Windows PowerShell on other systems: it runs the script beside
// the shim with the arguments it was handed and leaves the pipes connected.
const POWERSHELL = `#!${process.execPath}
const { spawnSync } = require("node:child_process");
const script = process.env.QUOTA_AXI_COMMAND.replace(/codex\\.cmd$/, "app-server.cjs");
const args = [];
while (process.env["QUOTA_AXI_ARG_" + args.length] !== undefined)
  args.push(process.env["QUOTA_AXI_ARG_" + args.length]);
const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit" });
process.exit(result.status ?? 1);
`;

let root: string | undefined;

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

describe("built Codex CLI behind an npm Windows shim", () => {
  it("reads quota over the app-server session started through codex.cmd", () => {
    root = mkdtempSync(join(tmpdir(), "quota-axi-codex-shim-"));
    const home = join(root, "home");
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(join(root, "app-server.cjs"), APP_SERVER);
    // Not executable, so a direct spawn fails here as it does on Windows.
    writeFileSync(
      join(root, "codex.cmd"),
      `@echo off\r\n"${process.execPath}" "%~dp0app-server.cjs" %*\r\n`,
      { mode: 0o600 },
    );
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: join(root, "cache"),
      QUOTA_AXI_CODEX_BINARY: join(root, "codex.cmd"),
      PATH: process.env.PATH ?? "",
    };
    if (process.platform === "win32") {
      env.SystemRoot = process.env.SystemRoot;
      env.PATHEXT = process.env.PATHEXT;
    } else {
      writeFileSync(join(root, "powershell.exe"), POWERSHELL, { mode: 0o700 });
      env.PATH = `${root}${delimiter}${env.PATH}`;
    }

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        AS_WINDOWS,
        BUILT_CLI_ENTRYPOINT,
        "--provider",
        "codex",
        "--json",
        "--full",
      ],
      { encoding: "utf8", timeout: 20_000, env },
    );
    if (result.error) throw result.error;
    expect(result.status, result.stderr).toBe(0);
    const json = JSON.parse(result.stdout) as QuotaAxiResponse;
    expect(json.providers[0]).toMatchObject({
      provider: "codex",
      source: "cli-rpc",
      windows: [{ id: "weekly", kind: "weekly" }],
      state: { status: "fresh", stale: false },
    });
  }, 30_000);

  it("reports Codex sign-in required when the shimmed app-server is signed out", () => {
    root = mkdtempSync(join(tmpdir(), "quota-axi-codex-shim-"));
    const home = join(root, "home");
    mkdirSync(home, { mode: 0o700 });
    writeFileSync(join(root, "app-server.cjs"), SIGNED_OUT_APP_SERVER);
    writeFileSync(
      join(root, "codex.cmd"),
      `@echo off\r\n"${process.execPath}" "%~dp0app-server.cjs" %*\r\n`,
      { mode: 0o600 },
    );
    const env: NodeJS.ProcessEnv = {
      HOME: home,
      USERPROFILE: home,
      XDG_CACHE_HOME: join(root, "cache"),
      QUOTA_AXI_CODEX_BINARY: join(root, "codex.cmd"),
      PATH: process.env.PATH ?? "",
    };
    if (process.platform === "win32") {
      env.SystemRoot = process.env.SystemRoot;
      env.PATHEXT = process.env.PATHEXT;
    } else {
      writeFileSync(join(root, "powershell.exe"), POWERSHELL, { mode: 0o700 });
      env.PATH = `${root}${delimiter}${env.PATH}`;
    }

    const result = spawnSync(
      process.execPath,
      [
        "--import",
        AS_WINDOWS,
        BUILT_CLI_ENTRYPOINT,
        "--provider",
        "codex",
        "--json",
        "--full",
      ],
      { encoding: "utf8", timeout: 20_000, env },
    );
    if (result.error) throw result.error;
    const json = JSON.parse(result.stdout) as QuotaAxiResponse;
    expect(json.providers[0]).toMatchObject({
      provider: "codex",
      state: {
        status: "auth_required",
        error: "Codex sign-in required",
      },
    });
    expect(JSON.stringify(json)).not.toContain("spawn EINVAL");
  }, 30_000);
});
