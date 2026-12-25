import { spawn } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  commandExists,
  currentUserProcessListArgs,
  execFileText,
  terminateChild,
} from "../../src/lib/process.js";

const originalPath = process.env.PATH;
const originalPathExt = process.env.PATHEXT;
let tempDir: string | undefined;

afterEach(() => {
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  if (originalPathExt === undefined) delete process.env.PATHEXT;
  else process.env.PATHEXT = originalPathExt;
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

describe("commandExists", () => {
  it("finds executables from PATH without shell probes", async () => {
    tempDir = mkdtempSync(join(tmpdir(), "quota-axi-path-"));
    const command = "quota-axi-fixture";
    const file =
      process.platform === "win32"
        ? join(tempDir, `${command}.CMD`)
        : join(tempDir, command);
    writeFileSync(
      file,
      process.platform === "win32" ? "@echo off\r\n" : "#!/bin/sh\nexit 0\n",
    );
    chmodSync(file, 0o700);
    process.env.PATH = tempDir;
    process.env.PATHEXT = ".CMD;.EXE";

    expect(await commandExists(command)).toBe(true);
    expect(await commandExists("quota-axi-missing")).toBe(false);
  });
});

describe("execFileText", () => {
  it
    .skipIf(process.platform === "win32")
    .each(["alone", "before Claude", "after Claude"])(
    "preserves default SIGTERM exit when a probe starts %s",
    async (order) => {
      const directory = mkdtempSync(join(tmpdir(), "quota-axi-signal-"));
      tempDir = directory;
      // Both fake CLIs ignore TERM and expire independently of the runner,
      // after the longest startup (two 6s readiness waits) plus 4s cleanup.
      const fixture = (name: string) => {
        const file = join(directory, name + ".cjs");
        writeFileSync(
          file,
          `#!${process.execPath}
process.on("SIGTERM", () => {});
require("node:fs").writeFileSync(__filename + ".pid", String(process.pid));
setTimeout(() => process.exit(0), 12000);
`,
          { mode: 0o700 },
        );
        return file;
      };
      const probe = fixture("probe");
      const claude = fixture("claude");
      const runner = spawn(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          `
import { execFileText } from "./src/lib/process.ts";
import { fetchClaudeNativeQuota } from "./src/providers/claude-native-quota.ts";
const startProbe = () => execFileText(process.env.PROBE, [], 0).catch(() => {});
if (process.env.ORDER === "after Claude") process.once("message", startProbe);
else startProbe();
if (process.env.ORDER !== "alone") {
  await fetchClaudeNativeQuota({ findClaude: async () => process.env.CLAUDE });
}
`,
        ],
        {
          env: {
            PATH: process.env.PATH,
            ORDER: order,
            PROBE: probe,
            CLAUDE: claude,
          },
          stdio: ["ignore", "ignore", "inherit", "ipc"],
        },
      );
      const children = new Set<number>();
      const ready = async (file: string) => {
        const pid = await vi.waitFor(
          () => {
            const value = Number(readFileSync(file + ".pid", "utf8"));
            expect(value).toBeGreaterThan(1);
            return value;
          },
          // tsx startup alone can take seconds under parallel suite load.
          { timeout: 6000 },
        );
        children.add(pid);
      };
      try {
        if (order !== "alone") await ready(claude);
        if (order === "after Claude") runner.send("start");
        await ready(probe);
        runner.kill("SIGTERM");
        await vi.waitFor(
          () => {
            expect(runner.signalCode).toBe("SIGTERM");
            for (const pid of children) {
              expect(() => process.kill(pid, 0)).toThrow(
                expect.objectContaining({ code: "ESRCH" }),
              );
              children.delete(pid);
            }
          },
          // Native shutdown gives TERM-resistant children two seconds before KILL.
          { timeout: 4000 },
        );
      } finally {
        runner.kill("SIGKILL");
        for (const pid of children) {
          try {
            process.kill(pid, "SIGKILL");
          } catch {
            // Already cleaned up by the runner.
          }
        }
      }
    },
    20000,
  );

  it.skipIf(process.platform === "win32")(
    "rejects at the deadline and stops a TERM-resistant probe and its descendant",
    async () => {
      tempDir = mkdtempSync(join(tmpdir(), "quota-axi-timeout-"));
      const pids = join(tempDir, "pids");
      // Both processes self-expire even if the timeout regresses.
      const fixture = `
        process.on("SIGTERM", () => {});
        require("node:fs").appendFileSync(process.argv[1], process.pid + "\\n");
        setTimeout(() => process.exit(0), 6000);
      `;
      const parent = `
        ${fixture}
        require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(fixture)}, process.argv[1]], {stdio:"inherit"});
      `;
      const start = performance.now();
      await expect(
        execFileText(process.execPath, ["-e", parent, pids], 1500),
      ).rejects.toMatchObject({ code: "ETIMEDOUT", killed: true });
      expect(performance.now() - start).toBeLessThan(3500);
      const processes = readFileSync(pids, "utf8")
        .trim()
        .split("\n")
        .map(Number);
      expect(processes).toHaveLength(2);
      await vi.waitFor(
        () => {
          for (const pid of processes)
            expect(() => process.kill(pid, 0)).toThrow(
              expect.objectContaining({ code: "ESRCH" }),
            );
        },
        { timeout: 2500 },
      );
    },
    10000,
  );

  it.skipIf(process.platform === "win32")(
    "kills a TERM-resistant probe group when the caller is interrupted",
    async () => {
      tempDir = mkdtempSync(join(tmpdir(), "quota-axi-interrupt-"));
      const pids = join(tempDir, "pids");
      const fixture = `
        process.on("SIGTERM", () => {});
        require("node:fs").appendFileSync(process.argv[1], process.pid + "\\n");
        setTimeout(() => process.exit(0), 6000);
      `;
      const parent = `
        require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(fixture)}, process.argv[1]], {stdio:"inherit"});
        ${fixture}
      `;
      const baseline = process.listenerCount("SIGTERM");
      const caller = () => {};
      process.on("SIGTERM", caller);
      try {
        const probe = execFileText(process.execPath, ["-e", parent, pids], 0);
        const outcome = probe.then(
          () => "resolved",
          (error: { signal?: string }) => error.signal,
        );
        await vi.waitFor(
          () =>
            expect(readFileSync(pids, "utf8").trim().split("\n")).toHaveLength(
              2,
            ),
          { timeout: 3000 },
        );
        const start = performance.now();
        process.emit("SIGTERM", "SIGTERM");
        expect(await outcome).toBe("SIGKILL");
        const processes = readFileSync(pids, "utf8")
          .trim()
          .split("\n")
          .map(Number);
        await vi.waitFor(
          () => {
            for (const pid of processes)
              expect(() => process.kill(pid, 0)).toThrow(
                expect.objectContaining({ code: "ESRCH" }),
              );
          },
          { timeout: 1000 },
        );
        expect(performance.now() - start).toBeLessThan(2000);
      } finally {
        process.removeListener("SIGTERM", caller);
      }
      expect(process.listenerCount("SIGTERM")).toBe(baseline);
    },
    10000,
  );

  it("reports stderr but not stdout like execFile on a non-zero exit", async () => {
    const script =
      "process.stdout.write('synthetic-' + 'secret'); process.stderr.write('Error: no such table: credential'); process.exitCode = 1";
    const error = await execFileText(
      process.execPath,
      ["-e", script],
      5000,
    ).catch((caught: unknown) => caught);
    const cmd = `${process.execPath} -e ${script}`;
    expect(error).toMatchObject({
      message: `Command failed: ${cmd}\nError: no such table: credential`,
      code: 1,
      killed: false,
      signal: null,
      cmd,
    });
    expect(JSON.stringify(error)).not.toContain("synthetic-secret");
    expect(String((error as Error).message)).not.toContain("synthetic-secret");
  });

  it("retains per-stream byte limits and partial UTF-8 output", async () => {
    const script =
      "process.stderr.write('abc'); process.stdout.write(Buffer.from([226])); setImmediate(() => process.stdout.write(Buffer.from([130, 172])))";
    await expect(
      execFileText(process.execPath, ["-e", script], 5000, 3),
    ).resolves.toBe("€");
    await expect(
      execFileText(
        process.execPath,
        ["-e", "process.stderr.write('abcd')"],
        5000,
        3,
      ),
    ).rejects.toMatchObject({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" });
  });
});

describe("terminateChild", () => {
  it.skipIf(process.platform === "win32")(
    "force-kills a child that ignores SIGTERM",
    async () => {
      const child = spawn(process.execPath, [
        "-e",
        "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); process.stdout.write('ready');",
      ]);
      await new Promise((resolve) => child.stdout?.once("data", resolve));
      terminateChild(child);
      const signal = await new Promise((resolve) =>
        child.once("exit", (_code, exitSignal) => resolve(exitSignal)),
      );
      expect(signal).toBe("SIGKILL");
    },
    10_000,
  );
});

describe("currentUserProcessListArgs", () => {
  it("omits the BSD -x selector on Linux, where procps rejects it", () => {
    expect(currentUserProcessListArgs(1000)).toEqual(
      process.platform === "linux"
        ? ["-u", "1000", "-o", "pid=,command="]
        : ["-x", "-u", "1000", "-o", "pid=,command="],
    );
  });

  it.skipIf(process.platform === "win32")(
    "lists this process when handed to the real ps",
    async () => {
      const output = await execFileText(
        "ps",
        currentUserProcessListArgs(process.geteuid?.() ?? 0),
        5_000,
      );
      expect(output).toMatch(new RegExp(`^\\s*${process.pid}\\s`, "m"));
    },
    10_000,
  );
});
