import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import * as path from "node:path";

/**
 * `spawn` with piped stdio for a session that stays open, such as
 * `codex app-server`. Node refuses to start `.cmd` and `.bat` files directly
 * (`spawn EINVAL`), so npm's Windows shims go through `shimInvocation`.
 */
export function spawnPiped(
  command: string,
  args: string[],
  env: NodeJS.ProcessEnv,
): ChildProcessWithoutNullStreams {
  const invocation = shimInvocation(command, args, env);
  return spawn(invocation.command, invocation.args, {
    stdio: ["pipe", "pipe", "pipe"],
    env: invocation.environment ?? env,
  });
}

export function shimInvocation(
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
