import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { terminateChild } from "./process.js";
import type { RemoteConfig, RemoteEntry } from "./user-config.js";
import {
  PROVIDER_IDS,
  SELECTION_SCALAR_KEY,
  type DeviceReport,
  type ProviderId,
  type ProviderQuota,
  type QuotaAxiResponse,
} from "../types.js";

/**
 * Environment switch that turns the multi-device read off. The remote side of
 * every read sets it, so a remote that lists this device in its own `remotes`
 * can never start a read loop; a user can set it to get a local-only report.
 */
export const REMOTES_ENV = "QUOTA_AXI_REMOTES";

/** Set on a remote read so the other device sends its configured lane names. */
export const ACCOUNT_LABELS_ENV = "QUOTA_AXI_ACCOUNT_LABELS";

export const REMOTE_CONNECT_TIMEOUT_SECONDS = 5;
export const REMOTE_TOTAL_TIMEOUT_MS = 25_000;
const REMOTE_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const ERROR_WIDTH = 100;
/** Characters of a lane name a card keeps before its 20-column cut. */
const CARD_NAME_PREFIX = 19;

/** What the multi-device read forwards to each remote's own `quota-axi --json`. */
export type RemoteReadRequest = {
  /** Set only when `--provider` named providers; otherwise the remote decides. */
  providers?: ProviderId[];
  noCredentialRefresh: boolean;
  maxAgeSeconds?: number;
};

export type SshInvocation = {
  target: string;
  command: string;
  /** Arguments for the ssh binary, ending with `-- <target> <command>`. */
  args: string[];
  timeoutMs: number;
};

export type SshOutcome = {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  /** The ssh binary could not be started at all. */
  spawnError?: string;
};

/** Runs one ssh invocation. Tests pass a fake; production spawns `ssh`. */
export type SshRunner = (invocation: SshInvocation) => Promise<SshOutcome>;

export type RemoteResult =
  | { device: string; status: "ok"; providers: ProviderQuota[]; help: string[] }
  | { device: string; status: "offline" | "unsupported"; error: string };

/**
 * Whether this process should read remotes: some are configured or listed
 * invalid, the switch is not off, and nothing makes the read local by design.
 */
export function remotesEnabled(
  config: RemoteConfig,
  environment: Record<string, string | undefined> = process.env,
): boolean {
  if (environment[REMOTES_ENV]?.trim().toLowerCase() === "off") return false;
  return config.remotes.length > 0 || config.invalid.length > 0;
}

/**
 * Read every configured remote in parallel. Only the remote tool's own quota
 * JSON crosses ssh: no credential, token, or auth file is copied or requested,
 * and the command run is fixed, never taken from the config. A remote that is
 * offline, slow, refuses, or answers with something that is not quota JSON
 * becomes one `offline` result with a short reason, and one whose shell is
 * recognized as unable to run `env` becomes one `unsupported` result. A read
 * never throws and never delays the others past `REMOTE_TOTAL_TIMEOUT_MS`.
 */
export async function readRemoteDevices(
  config: RemoteConfig,
  request: RemoteReadRequest,
  run: SshRunner = runSsh,
): Promise<RemoteResult[]> {
  const invalid: RemoteResult[] = config.invalid.map((entry) => ({
    device: entry.label,
    status: "offline",
    error: entry.reason,
  }));
  const read = await Promise.all(
    config.remotes.map((remote) => readRemote(remote, request, run)),
  );
  return [...read, ...invalid];
}

async function readRemote(
  remote: RemoteEntry,
  request: RemoteReadRequest,
  run: SshRunner,
): Promise<RemoteResult> {
  const command = remoteCommand(request);
  let outcome: SshOutcome;
  try {
    outcome = await run({
      target: remote.ssh,
      command,
      args: sshArguments(remote.ssh, command),
      timeoutMs: REMOTE_TOTAL_TIMEOUT_MS,
    });
  } catch (error) {
    return offline(remote.label, `ssh failed: ${describe(error)}`);
  }
  if (outcome.spawnError) {
    return offline(remote.label, `ssh could not start: ${outcome.spawnError}`);
  }
  if (outcome.timedOut) {
    return offline(
      remote.label,
      `timed out after ${REMOTE_TOTAL_TIMEOUT_MS / 1000}s`,
    );
  }
  // A remote whose every provider failed still exits non-zero with valid
  // JSON, so a parseable report wins over the exit code.
  const report = parseRemoteReport(outcome.stdout);
  if (report?.error) return offline(remote.label, report.error);
  if (report) {
    return {
      device: remote.label,
      status: "ok",
      providers: report.providers,
      help: report.help,
    };
  }
  const detail = firstLine(outcome.stderr);
  if (outcome.exitCode === 255) {
    // ssh already prefixes its own errors with `ssh: `.
    return offline(
      remote.label,
      detail ? `ssh: ${detail.replace(/^ssh: /, "")}` : "ssh connection failed",
    );
  }
  const shellError = stripVTControlCharacters(outcome.stderr);
  if (
    outcome.exitCode !== 0 &&
    (/^\s*'env' is not recognized as an internal or external command/i.test(
      shellError,
    ) ||
      /^\s*env\s*:\s*The term 'env' is not recognized as (?:the|a) name of a cmdlet/i.test(
        shellError,
      ))
  ) {
    return {
      device: remote.label,
      status: "unsupported",
      error: "remote shell cannot run env; a POSIX shell and env are required",
    };
  }
  if (outcome.exitCode === 127) {
    return offline(
      remote.label,
      "quota-axi not found on that device's non-interactive ssh PATH",
    );
  }
  if (outcome.exitCode !== 0) {
    const reason = reportedError(outcome.stdout) ?? detail;
    return offline(
      remote.label,
      reason
        ? `quota-axi exited ${outcome.exitCode}: ${reason}`
        : `quota-axi exited ${outcome.exitCode}`,
    );
  }
  return offline(remote.label, "reply was not quota-axi JSON");
}

function offline(device: string, error: string): RemoteResult {
  return { device, status: "offline", error: oneLine(error) };
}

/**
 * The fixed remote command. Provider ids come from the closed provider list,
 * and the device is told not to read remotes of its own. `--full` is what
 * carries account identity, which is turned into a card name and then dropped.
 */
export function remoteCommand(request: RemoteReadRequest): string {
  const parts = [
    "env",
    `${REMOTES_ENV}=off`,
    `${ACCOUNT_LABELS_ENV}=1`,
    "quota-axi",
    "--json",
    "--full",
  ];
  if (request.providers && request.providers.length > 0) {
    parts.push("--provider", request.providers.join(","));
  }
  if (request.noCredentialRefresh) parts.push("--no-credential-refresh");
  if (request.maxAgeSeconds !== undefined) {
    parts.push("--max-age", `${Math.floor(request.maxAgeSeconds)}s`);
  }
  return parts.join(" ");
}

/**
 * Non-interactive ssh: no prompt of any kind and one short connect attempt, so
 * an offline device fails fast. The read may reuse a shared connection but
 * never becomes one that other sessions depend on, and it opens no forwarding
 * from the ssh config. `--` keeps a target from ever being read as an option.
 */
export function sshArguments(target: string, command: string): string[] {
  return [
    "-n",
    "-T",
    "-o",
    "BatchMode=yes",
    "-o",
    `ConnectTimeout=${REMOTE_CONNECT_TIMEOUT_SECONDS}`,
    "-o",
    "ConnectionAttempts=1",
    "-o",
    "ControlMaster=no",
    "-o",
    "ClearAllForwardings=yes",
    "-o",
    "LogLevel=ERROR",
    "--",
    target,
    command,
  ];
}

/**
 * The remote reply, if it is a quota-axi `--json` report. A report schema this
 * build does not read gives `error` and no rows. Rows of a provider this build
 * does not know, and any row whose fields the renderers cannot read, are
 * dropped one by one so a newer remote never breaks the local report. Each
 * lane is named by the remote's own configured label, else by the name part
 * of its account email; account identity, locators, and source attempts are
 * then removed.
 */
export function parseRemoteReport(
  stdout: string,
): { providers: ProviderQuota[]; help: string[]; error?: string } | undefined {
  const payload = parseJsonObject(stdout);
  if (!payload || typeof payload.schemaVersion !== "number") return undefined;
  if (payload.schemaVersion !== 5 && payload.schemaVersion !== 6) {
    return {
      providers: [],
      help: [],
      error: `quota-axi report schema ${payload.schemaVersion} is not supported`,
    };
  }
  if (!Array.isArray(payload.providers)) return undefined;
  const taken = new Map<string, number>();
  const providers = payload.providers
    .filter(isProviderRow)
    .map((row): ProviderQuota => {
      const { account, accountLocator, accountLabel, attempts, ...rest } =
        row as Record<string, unknown>;
      void accountLocator;
      void attempts;
      const provider = rest as unknown as ProviderQuota;
      const name = laneName(accountLabel, account);
      if (!name) return provider;
      // Lanes of one provider whose names read the same on a card are numbered,
      // number first because a card cuts a long name from its end.
      const key = JSON.stringify([
        provider.provider,
        [...name].slice(0, CARD_NAME_PREFIX).join(""),
      ]);
      const count = (taken.get(key) ?? 0) + 1;
      taken.set(key, count);
      return {
        ...provider,
        accountLabel: count === 1 ? name : `${count} ${name}`,
      };
    });
  const help = Array.isArray(payload.help)
    ? payload.help
        .filter((line): line is string => typeof line === "string")
        .map(printable)
    : [];
  return { providers, help };
}

function laneName(label: unknown, account: unknown): string | undefined {
  if (typeof label === "string" && oneLine(label)) return oneLine(label);
  const email = isRecord(account) ? account.email : undefined;
  if (typeof email !== "string") return undefined;
  const at = email.indexOf("@");
  return at > 0 ? oneLine(email.slice(0, at + 1)) : undefined;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
  const attempt = (candidate: string): Record<string, unknown> | undefined => {
    try {
      const value: unknown = JSON.parse(candidate);
      return isRecord(value) ? value : undefined;
    } catch {
      return undefined;
    }
  };
  const direct = attempt(text);
  if (direct) return direct;
  // A login script on the remote can print a banner ahead of the JSON.
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start
    ? attempt(text.slice(start, end + 1))
    : undefined;
}

type Check = (value: unknown) => boolean;

const text: Check = (value) => typeof value === "string";
const number: Check = (value) => Number.isFinite(value);
const flag: Check = (value) => typeof value === "boolean";
const optional =
  (check: Check): Check =>
  (value) =>
    value === undefined || check(value);
const listOf =
  (check: Check): Check =>
  (value) =>
    Array.isArray(value) && value.every(check);
const shape =
  (fields: Record<string, Check>): Check =>
  (value) =>
    isRecord(value) &&
    Object.entries(fields).every(([name, check]) => check(value[name]));
const optionalText = optional(text);
const optionalNumber = optional(number);
const optionalTexts = optional(listOf(text));

const isWindow = shape({
  id: text,
  label: text,
  percentUsed: optionalNumber,
  percentRemaining: optionalNumber,
  shareOf: optionalText,
  resetsAt: optionalText,
  resetText: optionalText,
  pace: optional(
    shape({
      status: text,
      reason: optionalText,
      timeRemainingPercent: optionalNumber,
      elapsedPercent: optionalNumber,
      reservePercentPoints: optionalNumber,
      burnMultiple: optionalNumber,
      projectedExhaustedAt: optionalText,
      projectionConfidence: optionalText,
      cycleSeconds: optionalNumber,
    }),
  ),
});

const isAvailability = shape({
  scope: text,
  status: text,
  effectivePercentRemaining: optionalNumber,
  boundedBy: listOf(text),
  limitingWindowIds: optionalTexts,
  boundConflict: optional(
    shape({ exhaustedWindowIds: listOf(text), liveWindowIds: listOf(text) }),
  ),
  pace: optional(
    shape({
      status: text,
      aheadWindowIds: optionalTexts,
      behindWindowIds: optionalTexts,
      onPaceWindowIds: optionalTexts,
      unknownWindowIds: optionalTexts,
      worstReservePercentPoints: optionalNumber,
      worstReserveWindowId: optionalText,
    }),
  ),
  runway: optional(
    shape({
      status: text,
      usableRunwaySeconds: optionalNumber,
      projectedExhaustedAt: optionalText,
      limitingWindowId: optionalText,
      projectionConfidence: optionalText,
      unmeasurableWindowIds: optionalTexts,
    }),
  ),
  selection: optional(
    shape({
      status: text,
      [SELECTION_SCALAR_KEY]: optionalNumber,
      unmeasurableWindowIds: optionalTexts,
    }),
  ),
});

/** Every field the TOON, JSON, and TUI renderers read from a remote row. */
const isProviderRow = shape({
  provider: (value) => (PROVIDER_IDS as readonly unknown[]).includes(value),
  accountKey: optionalText,
  accountKeys: optionalTexts,
  source: optionalText,
  plan: optionalText,
  windows: listOf(isWindow),
  quotaSemantics: optional(
    shape({
      status: text,
      effectiveAvailability: listOf(isAvailability),
      unresolvedWindowIds: optionalTexts,
    }),
  ),
  credits: optional(
    shape({
      remaining: optionalNumber,
      unlimited: optional(flag),
      unit: optionalText,
      balances: optional(listOf(shape({ remaining: number, unit: text }))),
    }),
  ),
  jobs: optional(
    shape({
      sampled: number,
      completed: number,
      failed: number,
      other: number,
    }),
  ),
  state: shape({
    status: text,
    stale: flag,
    refreshedAt: optionalText,
    error: optionalText,
    retryAfter: optionalText,
    authStatus: optionalText,
    reason: optionalText,
    remedyCommand: optionalText,
    untrustedWindowIds: optionalTexts,
    degradedSources: optional(
      listOf(shape({ source: text, error: optionalText })),
    ),
    sourcesTried: optionalTexts,
    reused: optional(flag),
  }),
});

/**
 * Merge the local report with the remote readings. Every row carries its
 * `device`, `devices` lists each device with its status, and a device that
 * gave no reading is named there instead of silently missing. Remote rows keep
 * the numbers and advice their own device computed; the local advice pass has
 * already run, so no remedy meant for one device is rewritten for another.
 */
export function mergeDeviceReadings(
  local: QuotaAxiResponse,
  localLabel: string,
  remotes: RemoteResult[],
): QuotaAxiResponse {
  const devices: DeviceReport[] = [{ device: localLabel, status: "ok" }];
  const rows: ProviderQuota[] = local.providers.map((provider) => ({
    ...provider,
    device: localLabel,
  }));
  const help = [...(local.help ?? [])];
  for (const result of remotes) {
    if (result.status !== "ok") {
      devices.push({
        device: result.device,
        status: result.status,
        error: result.error,
      });
      continue;
    }
    devices.push({ device: result.device, status: "ok" });
    for (const provider of result.providers) {
      rows.push({ ...provider, device: result.device });
    }
    help.push(...result.help.map((line) => `${result.device}: ${line}`));
  }
  // An expanded report names every lane's account, so one remote that expands
  // makes every row carry an accountKey, exactly as a local report does.
  const expanded = rows.some((provider) => provider.accountKey);
  const providers = expanded
    ? rows.map((provider) => {
        const accountKey = provider.accountKey ?? "default";
        return {
          ...provider,
          accountKey,
          accountKeys: provider.accountKeys ?? [accountKey],
        };
      })
    : rows;
  return {
    generatedAt: local.generatedAt,
    // A row is now identified by its device too, so a consumer that keys on
    // provider and accountKey must not read this as schema 5 or 6.
    schemaVersion: 7,
    providers,
    devices,
    ...(help.length > 0 ? { help } : {}),
  };
}

export const runSsh: SshRunner = (invocation) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let truncated = false;
    let timedOut = false;
    let settled = false;
    const finish = (outcome: SshOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };
    const child = spawn("ssh", invocation.args, {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      timedOut = true;
      terminateChild(child);
      finish({ stdout, stderr, exitCode: null, timedOut: true });
    }, invocation.timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (stdout.length + chunk.length > REMOTE_MAX_OUTPUT_BYTES) {
        truncated = true;
        terminateChild(child);
        return;
      }
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 4096) stderr += chunk;
    });
    child.on("error", (error) => {
      finish({
        stdout,
        stderr,
        exitCode: null,
        timedOut: false,
        spawnError: describe(error),
      });
    });
    child.on("close", (code) => {
      finish({
        // A reply cut at the size limit is not JSON, so it reads as failure.
        stdout: truncated ? "" : stdout,
        stderr,
        exitCode: truncated ? 1 : code,
        timedOut,
      });
    });
  });

/** The message of the TOON `error:` line quota-axi prints on stdout. */
function reportedError(stdout: string): string | undefined {
  return /^error: (.+)$/m
    .exec(stdout)?.[1]
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .replace(/\\(["\\])/g, "$1");
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/).find((entry) => entry.trim() !== "");
  return line ? oneLine(line) : "";
}

function printable(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim();
}

/** One printable line, bounded, so a reason can sit in a TOON cell or a card. */
function oneLine(text: string): string {
  const clean = printable(text);
  const chars = [...clean];
  return chars.length > ERROR_WIDTH
    ? `${chars.slice(0, ERROR_WIDTH - 1).join("")}…`
    : clean;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
