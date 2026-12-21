import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  mergeDeviceReadings,
  parseRemoteReport,
  readRemoteDevices,
  remoteCommand,
  remotesEnabled,
  runSsh,
  sshArguments,
  type SshInvocation,
  type SshOutcome,
  type SshRunner,
} from "../../src/lib/remote-devices.js";
import { annotateQuotaAdvice } from "../../src/advice.js";
import { renderQuotaToon } from "../../src/render.js";
import { renderQuotaTui } from "../../src/tui.js";
import type { RemoteConfig } from "../../src/lib/user-config.js";
import type { ProviderQuota, QuotaAxiResponse } from "../../src/types.js";

let temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories = [];
});

function row(
  provider: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    provider,
    plan: "Pro Plan",
    windows: [],
    state: { status: "fresh", stale: false },
    ...extra,
  };
}

function remoteJson(
  providers: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    generatedAt: "2026-12-05T00:00:00.000Z",
    schemaVersion: 6,
    providers,
    ...extra,
  });
}

function ok(stdout: string, exitCode = 0): SshOutcome {
  return { stdout, stderr: "", exitCode, timedOut: false };
}

const CONFIG: RemoteConfig = {
  localLabel: "Laptop",
  remotes: [
    { label: "Desktop", ssh: "desktop" },
    { label: "Server", ssh: "buildbox" },
  ],
  invalid: [],
};

const REQUEST = { noCredentialRefresh: false };

describe("remoteCommand and sshArguments", () => {
  it("runs the remote tool's own --json and switches its remotes off", () => {
    expect(remoteCommand(REQUEST)).toBe(
      "env QUOTA_AXI_REMOTES=off QUOTA_AXI_ACCOUNT_LABELS=1 quota-axi --json --full",
    );
    expect(
      remoteCommand({
        providers: ["codex", "claude"],
        noCredentialRefresh: true,
        maxAgeSeconds: 90,
      }),
    ).toBe(
      "env QUOTA_AXI_REMOTES=off QUOTA_AXI_ACCOUNT_LABELS=1 quota-axi --json --full --provider codex,claude --no-credential-refresh --max-age 90s",
    );
  });

  it("asks for no prompt, one short connect, and never lets a target be an option", () => {
    const args = sshArguments("desktop", "cmd");
    expect(args).toContain("BatchMode=yes");
    expect(args).toContain("ConnectTimeout=5");
    expect(args).toContain("ConnectionAttempts=1");
    expect(args).toContain("ControlMaster=no");
    expect(args).toContain("ClearAllForwardings=yes");
    expect(args.slice(-3)).toEqual(["--", "desktop", "cmd"]);
  });
});

describe("readRemoteDevices", () => {
  it("reads every remote in parallel with the fixed command", async () => {
    const seen: SshInvocation[] = [];
    let running = 0;
    let peak = 0;
    const runner: SshRunner = async (invocation) => {
      seen.push(invocation);
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 20));
      running--;
      return ok(remoteJson([row("codex")]));
    };

    const results = await readRemoteDevices(CONFIG, REQUEST, runner);

    expect(peak).toBe(2);
    expect(seen.map((entry) => entry.target)).toEqual(["desktop", "buildbox"]);
    expect(seen[0].command).toBe(remoteCommand(REQUEST));
    expect(results.map((result) => [result.device, result.status])).toEqual([
      ["Desktop", "ok"],
      ["Server", "ok"],
    ]);
  });

  it("turns each failure into one offline result with a short reason", async () => {
    const outcomes: Record<string, SshOutcome | Error> = {
      desktop: {
        stdout: "",
        stderr: "",
        exitCode: null,
        timedOut: true,
      },
      buildbox: {
        stdout: "",
        stderr:
          "ssh: Could not resolve hostname buildbox\u001b[31m: no such host\n",
        exitCode: 255,
        timedOut: false,
      },
      refused: {
        stdout: "",
        stderr: "Permission denied (publickey).\n",
        exitCode: 255,
        timedOut: false,
      },
      missing: { stdout: "", stderr: "", exitCode: 127, timedOut: false },
      broken: {
        stdout: "",
        stderr: "boom\nsecond line",
        exitCode: 2,
        timedOut: false,
      },
      rejected: ok(
        'error: "unsupported provider: nope"\ncode: VALIDATION_ERROR\n',
        2,
      ),
      garbage: ok("<html>not json</html>"),
      noJson: ok("", 0),
      newer: ok(remoteJson([row("codex")], { schemaVersion: 7 })),
      spawn: {
        stdout: "",
        stderr: "",
        exitCode: null,
        timedOut: false,
        spawnError: "spawn ssh ENOENT",
      },
      throws: new Error("kaboom"),
    };
    const config: RemoteConfig = {
      localLabel: "Laptop",
      remotes: Object.keys(outcomes).map((name) => ({
        label: name,
        ssh: name,
      })),
      invalid: [{ label: "bad", reason: "invalid_config: missing label" }],
    };
    const runner: SshRunner = async ({ target }) => {
      const outcome = outcomes[target];
      if (outcome instanceof Error) throw outcome;
      return outcome;
    };

    const results = await readRemoteDevices(config, REQUEST, runner);
    const errors = Object.fromEntries(
      results.map((result) => [
        result.device,
        result.status === "offline" ? result.error : "ok",
      ]),
    );

    expect(errors).toEqual({
      desktop: "timed out after 25s",
      buildbox: "ssh: Could not resolve hostname buildbox [31m: no such host",
      refused: "ssh: Permission denied (publickey).",
      missing: "quota-axi not found on that device's non-interactive ssh PATH",
      broken: "quota-axi exited 2: boom",
      rejected: "quota-axi exited 2: unsupported provider: nope",
      garbage: "reply was not quota-axi JSON",
      noJson: "reply was not quota-axi JSON",
      newer: "quota-axi report schema 7 is not supported",
      spawn: "ssh could not start: spawn ssh ENOENT",
      throws: "ssh failed: kaboom",
      bad: "invalid_config: missing label",
    });
  });

  it("reports a recognized Windows shell rejection as unsupported, not offline", async () => {
    const errors = [
      "'env' is not recognized as an internal or external command,\r\noperable program or batch file.",
      "env : The term 'env' is not recognized as the name of a cmdlet, function, script file, or operable program.",
      "env: The term 'env' is not recognized as a name of a cmdlet, function, script file, or executable program.",
      "\u001b[31;1menv: \u001b[31;1mThe term 'env' is not recognized as a name of a cmdlet, function, script file, or executable program.\u001b[0m",
    ];
    for (const stderr of errors) {
      const results = await readRemoteDevices(
        { ...CONFIG, remotes: [CONFIG.remotes[0]] },
        REQUEST,
        async () => ({ stdout: "", stderr, exitCode: 1, timedOut: false }),
      );
      expect(results[0]).toEqual({
        device: "Desktop",
        status: "unsupported",
        error:
          "remote shell cannot run env; a POSIX shell and env are required",
      });
      const merged = mergeDeviceReadings(
        {
          generatedAt: "2026-12-05T00:00:00.000Z",
          schemaVersion: 5,
          providers: [],
        },
        "Laptop",
        results,
      );
      expect(merged.schemaVersion).toBe(7);
      expect(merged.devices?.[1].status).toBe("unsupported");
      expect(renderQuotaToon(merged, "quota-axi", false)).toContain(
        "device_unsupported",
      );
      expect(renderQuotaTui(merged, { columns: 80 })).toContain(
        "device unsupported",
      );
    }
    const failure = await readRemoteDevices(
      { ...CONFIG, remotes: [CONFIG.remotes[0]] },
      REQUEST,
      async () => ({
        stdout: "",
        stderr: "ssh: connection refused",
        exitCode: 255,
        timedOut: false,
      }),
    );
    expect(failure[0].status).toBe("offline");
  });

  it("accepts a parseable report even when the remote exits non-zero", async () => {
    const results = await readRemoteDevices(
      { ...CONFIG, remotes: [CONFIG.remotes[0]] },
      REQUEST,
      async () =>
        ok(
          remoteJson([
            row("codex", {
              state: { status: "auth_required", stale: false },
            }),
          ]),
          1,
        ),
    );
    expect(results[0].status).toBe("ok");
  });

  it("skips a banner printed ahead of the JSON", async () => {
    const results = await readRemoteDevices(
      { ...CONFIG, remotes: [CONFIG.remotes[0]] },
      REQUEST,
      async () => ok(`Welcome to Desktop\n${remoteJson([row("codex")])}\n`),
    );
    expect(results[0].status).toBe("ok");
  });
});

describe("parseRemoteReport", () => {
  it("keeps usable rows, drops unknown providers, and strips identity", () => {
    const report = parseRemoteReport(
      remoteJson(
        [
          row("codex", {
            account: { email: "someone@example.com" },
            accountLocator: { kind: "codex-home", path: "/secret/path" },
            attempts: [{ source: "x", status: "ok" }],
          }),
          row("not-a-provider"),
          { provider: "claude" },
          row("claude", { windows: "no" }),
        ],
        { help: ["Run this", 7] },
      ),
    );
    expect(report?.providers).toHaveLength(1);
    expect(report?.providers[0]).not.toHaveProperty("account");
    expect(report?.providers[0]).not.toHaveProperty("accountLocator");
    expect(report?.providers[0]).not.toHaveProperty("attempts");
    expect(report?.providers[0].plan).toBe("Pro Plan");
    expect(report?.help).toEqual(["Run this"]);
  });

  it.each([
    ["a null window", { windows: [null] }],
    ["a window without a label", { windows: [{ id: "weekly" }] }],
    ["semantics without scopes", { quotaSemantics: { status: "known" } }],
    [
      "a scope whose bounds are not a list",
      {
        quotaSemantics: {
          status: "known",
          effectiveAvailability: [
            { scope: "all_models", status: "known", boundedBy: "weekly" },
          ],
        },
      },
    ],
    [
      "degraded sources that are not a list",
      { state: { status: "fresh", stale: false, degradedSources: {} } },
    ],
    ["null credit balances", { credits: { balances: [null] } }],
    ["a plan that is not text", { plan: 7 }],
  ])("drops only the row with %s", (_name, extra) => {
    const report = parseRemoteReport(
      remoteJson([row("claude", extra), row("codex")]),
    );
    expect(report?.providers.map((p) => p.provider)).toEqual(["codex"]);
  });

  it("names lanes by the remote's label, else the email name", () => {
    const report = parseRemoteReport(
      remoteJson([
        row("codex", {
          accountLabel: "Work",
          account: { email: "you@example.com" },
        }),
        row("codex", { account: { email: "me@example.com" } }),
        row("codex", { account: { email: "me@other.example" } }),
        row("claude", { account: { email: "me@example.com" } }),
        row("copilot", { account: { organization: "x" } }),
      ]),
    );
    expect(report?.providers.map((p) => p.accountLabel)).toEqual([
      "Work",
      "me@",
      "2 me@",
      "me@",
      undefined,
    ]);
    expect(JSON.stringify(report)).not.toContain("example");
  });

  it("keeps long lane names apart once a card cuts them", () => {
    const report = parseRemoteReport(
      remoteJson([
        row("codex", { account: { email: "christopher.williams@a.example" } }),
        row("codex", { account: { email: "christopher.williams@b.example" } }),
        row("codex", { accountLabel: "christopher.williamson" }),
      ]),
    );
    const titles = renderQuotaTui(
      {
        generatedAt: "2026-12-05T00:00:00.000Z",
        schemaVersion: 6,
        providers: report!.providers,
      },
      {
        columns: 80,
        accountLabels: report!.providers.map((p) => p.accountLabel),
      },
    )
      .split("\n")
      .filter((line) => line.startsWith("╭"));
    expect(titles).toHaveLength(3);
    expect(new Set(titles).size).toBe(3);
  });

  it("keeps a remote's advice whole, without control characters", () => {
    const advice = annotateQuotaAdvice({
      generatedAt: "2026-12-05T00:00:00.000Z",
      providers: [
        row("claude", {
          state: { status: "auth_required", stale: false },
          attempts: [
            {
              source: "oauth-file",
              status: "skipped",
              error: "credentials_missing",
            },
            {
              source: "keychain",
              status: "skipped",
              error: "keychain_prompt_required",
              credentialPresent: true,
            },
          ],
        }),
      ] as unknown as ProviderQuota[],
    }).help!;
    expect(advice[0]).toContain("Always Allow");
    expect(
      parseRemoteReport(
        remoteJson([], { help: [...advice, "a\u001b[31mb\nc"] }),
      )?.help,
    ).toEqual([...advice, "a [31mb c"]);
  });

  it("rejects text that is not a report", () => {
    expect(parseRemoteReport("")).toBeUndefined();
    expect(parseRemoteReport("[]")).toBeUndefined();
    expect(parseRemoteReport('{"providers":"x"}')).toBeUndefined();
  });
});

describe("mergeDeviceReadings", () => {
  const local: QuotaAxiResponse = {
    generatedAt: "2026-12-05T00:00:00.000Z",
    schemaVersion: 5,
    providers: [row("codex")] as unknown as ProviderQuota[],
  };

  it("tags every row with its device and lists each device", () => {
    const merged = mergeDeviceReadings(local, "Laptop", [
      {
        device: "Desktop",
        status: "ok",
        providers: [row("codex")] as unknown as ProviderQuota[],
        help: ["Run `quota-axi --allow-keychain-prompt`"],
      },
      { device: "Server", status: "offline", error: "timed out after 25s" },
    ]);

    expect(merged.providers.map((p) => [p.provider, p.device])).toEqual([
      ["codex", "Laptop"],
      ["codex", "Desktop"],
    ]);
    expect(merged.devices).toEqual([
      { device: "Laptop", status: "ok" },
      { device: "Desktop", status: "ok" },
      { device: "Server", status: "offline", error: "timed out after 25s" },
    ]);
    expect(merged.schemaVersion).toBe(7);
    expect(merged.help).toEqual([
      "Desktop: Run `quota-axi --allow-keychain-prompt`",
    ]);
  });

  it("expands every row when one device names its accounts", () => {
    const merged = mergeDeviceReadings(local, "Laptop", [
      {
        device: "Desktop",
        status: "ok",
        providers: [
          row("codex", { accountKey: "codex-home:abc" }),
        ] as unknown as ProviderQuota[],
        help: [],
      },
    ]);
    expect(merged.schemaVersion).toBe(7);
    expect(merged.providers.map((p) => p.accountKey)).toEqual([
      "default",
      "codex-home:abc",
    ]);
    expect(merged.providers[0].accountKeys).toEqual(["default"]);
  });
});

describe("remotesEnabled", () => {
  it("is off without remotes and when the switch is off", () => {
    const none: RemoteConfig = {
      localLabel: "local",
      remotes: [],
      invalid: [],
    };
    expect(remotesEnabled(none, {})).toBe(false);
    expect(remotesEnabled(CONFIG, {})).toBe(true);
    expect(remotesEnabled(CONFIG, { QUOTA_AXI_REMOTES: "off" })).toBe(false);
    expect(
      remotesEnabled({ ...none, invalid: [{ label: "x", reason: "y" }] }, {}),
    ).toBe(true);
  });
});

describe.skipIf(process.platform === "win32")("runSsh", () => {
  function fakeSsh(script: string): string {
    const directory = mkdtempSync(join(tmpdir(), "quota-axi-fake-ssh-"));
    temporaryDirectories.push(directory);
    const file = join(directory, "ssh");
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    chmodSync(file, 0o755);
    return directory;
  }

  async function withPath(
    directory: string,
    invocation: Partial<SshInvocation>,
  ): Promise<SshOutcome> {
    const original = process.env.PATH;
    process.env.PATH = `${directory}:${original}`;
    try {
      return await runSsh({
        target: "t",
        command: "c",
        args: ["--", "t", "c"],
        timeoutMs: 5_000,
        ...invocation,
      });
    } finally {
      process.env.PATH = original;
    }
  }

  it("captures stdout, stderr and the exit status", async () => {
    const outcome = await withPath(
      fakeSsh("echo out; echo err >&2; exit 3"),
      {},
    );
    expect(outcome).toMatchObject({
      stdout: "out\n",
      stderr: "err\n",
      exitCode: 3,
      timedOut: false,
    });
  });

  it("stops a remote that outruns the total timeout", async () => {
    const outcome = await withPath(fakeSsh("sleep 30"), { timeoutMs: 200 });
    expect(outcome.timedOut).toBe(true);
  });

  it("reports a missing ssh binary instead of throwing", async () => {
    const original = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const outcome = await runSsh({
        target: "t",
        command: "c",
        args: [],
        timeoutMs: 1_000,
      });
      expect(outcome.spawnError).toBeDefined();
    } finally {
      process.env.PATH = original;
    }
  });
});
