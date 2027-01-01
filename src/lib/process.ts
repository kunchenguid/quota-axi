import { spawn, type ChildProcess } from "node:child_process";
import { constants } from "node:fs";
import { access, stat } from "node:fs/promises";
import * as path from "node:path";

export type ExecFileTextOptions = {
  maxBufferBytes?: number;
  env?: NodeJS.ProcessEnv;
};

const probeGroups = new Set<number>();
const interruptSignals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

function killProbeGroup(group: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-group, signal);
  } catch {
    // The group may already have exited.
  }
}

function onProbeInterrupt(signal: NodeJS.Signals): void {
  for (const group of probeGroups) killProbeGroup(group, "SIGKILL");
  probeGroups.clear();
  setProbeSignalListeners(false);
  if (process.listenerCount(signal) === 0) process.kill(process.pid, signal);
}

function setProbeSignalListeners(active: boolean): void {
  for (const signal of interruptSignals) {
    if (active) process.prependListener(signal, onProbeInterrupt);
    else process.removeListener(signal, onProbeInterrupt);
  }
}

function trackProbeGroup(group: number): void {
  if (probeGroups.size === 0) setProbeSignalListeners(true);
  probeGroups.add(group);
}

function releaseProbeGroup(group: number): void {
  if (!probeGroups.delete(group)) return;
  if (probeGroups.size === 0) setProbeSignalListeners(false);
}

export function otherSignalListenerCount(signal: NodeJS.Signals): number {
  return process
    .listeners(signal)
    .filter((listener) => listener !== onProbeInterrupt).length;
}

export function execFileText(
  command: string,
  args: string[],
  timeoutMs: number,
  optionsOrMaxBuffer: ExecFileTextOptions | number = {},
): Promise<string> {
  const options =
    typeof optionsOrMaxBuffer === "number"
      ? { maxBufferBytes: optionsOrMaxBuffer }
      : optionsOrMaxBuffer;
  return new Promise((resolve, reject) => {
    const invocation = shimInvocation(command, args, options.env);
    // execFile only signals the direct child. On POSIX give the probe its own
    // group so descendants holding the output pipes share its deadline.
    const grouped = process.platform !== "win32";
    const child = spawn(invocation.command, invocation.args, {
      detached: grouped,
      env: invocation.environment ?? options.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const group = grouped ? child.pid : undefined;
    if (group) trackProbeGroup(group);
    // A busy host's full ps table with command lines runs well past 1 MiB.
    const maxBuffer = options.maxBufferBytes ?? 16 * 1024 * 1024;
    const stdout: Uint8Array[] = [];
    const stderr: Uint8Array[] = [];
    let stopped = false;
    const stop = (code: string) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      reject(
        Object.assign(new Error("CLI probe failed"), {
          code,
          killed: code === "ETIMEDOUT",
        }),
      );
      child.stdout.destroy();
      child.stderr.destroy();
      if (!group) {
        child.kill();
        return;
      }
      killProbeGroup(group, "SIGTERM");
      // A descendant can survive the leader and close its pipes. Keep this
      // timer alive even after close, including for a one-shot CLI read.
      setTimeout(() => {
        if (!probeGroups.has(group)) return;
        killProbeGroup(group, "SIGKILL");
        releaseProbeGroup(group);
      }, 250);
    };
    const timer =
      timeoutMs > 0
        ? setTimeout(() => stop("ETIMEDOUT"), timeoutMs)
        : undefined;
    for (const stream of [child.stdout, child.stderr]) {
      let bytes = 0;
      stream.on("data", (chunk: Uint8Array) => {
        bytes += chunk.length;
        if (bytes > maxBuffer) return stop("ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
        (stream === child.stdout ? stdout : stderr).push(chunk);
      });
    }
    child.once("error", (error) => {
      clearTimeout(timer);
      if (group && !stopped) releaseProbeGroup(group);
      reject(error);
    });
    child.once("close", (code, signal) => {
      clearTimeout(timer);
      if (stopped) return;
      if (group) releaseProbeGroup(group);
      if (code === 0) resolve(Buffer.concat(stdout).toString());
      else {
        const cmd = [invocation.command, ...invocation.args].join(" ");
        reject(
          Object.assign(
            new Error(
              `Command failed: ${cmd}\n${Buffer.concat(stderr).toString()}`,
            ),
            { code, killed: false, signal, cmd },
          ),
        );
      }
    });
  });
}

function shimInvocation(
  command: string,
  args: string[],
  childEnvironment?: NodeJS.ProcessEnv,
): {
  command: string;
  args: string[];
  environment?: NodeJS.ProcessEnv;
} {
  if (
    process.platform !== "win32" ||
    ![".cmd", ".bat"].includes(path.win32.extname(command).toLowerCase())
  ) {
    return { command, args };
  }
  const environment: NodeJS.ProcessEnv = {
    ...(childEnvironment ?? process.env),
    QUOTA_AXI_COMMAND: validateWindowsArgument(command),
    ...Object.fromEntries(
      args.map((argument, index) => [
        `QUOTA_AXI_ARG_${index}`,
        validateWindowsArgument(argument),
      ]),
    ),
  };
  const script = [
    "$command = [Environment]::GetEnvironmentVariable('QUOTA_AXI_COMMAND')",
    "$arguments = @(",
    ...args.map(
      (_, index) =>
        `[Environment]::GetEnvironmentVariable('QUOTA_AXI_ARG_${index}')`,
    ),
    ")",
    "& $command @arguments",
    "exit $LASTEXITCODE",
  ].join(";");
  return {
    command: powershellPath(),
    args: [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-EncodedCommand",
      Buffer.from(script, "utf16le").toString("base64"),
    ],
    environment,
  };
}

function powershellPath(): string {
  const systemRoot = process.env.SystemRoot || process.env.WINDIR;
  return systemRoot
    ? path.win32.join(
        systemRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      )
    : "powershell.exe";
}

function validateWindowsArgument(value: string): string {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) {
      throw new TypeError("Windows command arguments cannot contain controls");
    }
  }
  return value;
}

export async function commandExists(command: string): Promise<boolean> {
  return (await findCommandPath(command)) !== undefined;
}

export async function findCommandPath(
  command: string,
): Promise<string | undefined> {
  const normalized = command.trim();
  if (normalized.length === 0) return undefined;
  for (const candidate of commandPathCandidates(normalized)) {
    if (await isExecutableFile(candidate)) return candidate;
  }
  return undefined;
}

function commandPathCandidates(command: string): string[] {
  if (hasPathSeparator(command)) return executableCandidates(command);
  const pathValue = process.env.PATH;
  if (!pathValue) return [];
  const pathApi = process.platform === "win32" ? path.win32 : path;
  const delimiter =
    process.platform === "win32" ? path.win32.delimiter : path.delimiter;
  return pathValue
    .split(delimiter)
    .map((entry) => entry.replace(/^"|"$/g, "") || ".")
    .filter((entry) => !skipWslWindowsMount(entry))
    .flatMap((entry) => executableCandidates(pathApi.join(entry, command)));
}

// WSL adds the Windows PATH to the Linux one, and every lookup under a drive
// mount crosses into Windows. Those programs are only used by explicit path.
function skipWslWindowsMount(entry: string): boolean {
  return (
    process.platform === "linux" &&
    Boolean(process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) &&
    /^\/mnt\/[a-z](\/|$)/.test(entry)
  );
}

function executableCandidates(file: string): string[] {
  if (process.platform !== "win32") return [file];
  const pathApi = path.win32;
  if (pathApi.extname(file)) return [file];
  const extensions = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD")
    .split(";")
    .map((extension) => extension.trim())
    .filter(Boolean);
  return extensions.map((extension) => `${file}${extension}`);
}

function hasPathSeparator(command: string): boolean {
  return command.includes("/") || command.includes("\\");
}

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    await access(
      file,
      process.platform === "win32" ? constants.F_OK : constants.X_OK,
    );
    return true;
  } catch {
    return false;
  }
}

export function terminateChild(child: ChildProcess): void {
  child.stdin?.destroy();
  child.stdout?.destroy();
  child.stderr?.destroy();
  child.kill("SIGTERM");
  if (child.exitCode !== null || child.signalCode !== null) return;
  const forceKill = setTimeout(() => child.kill("SIGKILL"), 2000);
  forceKill.unref();
  child.once("exit", () => clearTimeout(forceKill));
}

// Linux procps rejects the BSD `-x` selector alongside `-u` ("must set
// personality to get -x option"), so only macOS/BSD gets it. Both list the
// current user's processes including ones without a controlling terminal.
export function currentUserProcessListArgs(effectiveUid: number): string[] {
  const selector =
    process.platform === "linux"
      ? ["-u", String(effectiveUid)]
      : ["-x", "-u", String(effectiveUid)];
  return [...selector, "-o", "pid=,command="];
}
