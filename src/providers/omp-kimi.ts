import * as processUtils from "../lib/process.js";

/**
 * Kimi quota read through omp (`omp usage`). omp owns its sign-in and renews it
 * itself; quota-axi reads neither omp's store nor any token.
 */
export const OMP_KIMI_CREDENTIAL_SOURCE = "omp:kimi-code";

const OMP_COMMAND = "omp";
const OMP_PROVIDER = "kimi-code";
// --no-extensions keeps omp from loading code out of the current directory.
const OMP_ARGS = [
  "usage",
  "--json",
  "--redact",
  "--provider",
  OMP_PROVIDER,
  "--no-extensions",
];
const OMP_TIMEOUT_MS = 15_000;
/**
 * omp refetches usage every five minutes, and when that fails it keeps serving
 * the last good report for up to a day. Anything older than this is such a
 * leftover, not a current reading.
 */
const OMP_MAX_READING_AGE_MS = 10 * 60_000;

/** omp window id to the `/usages` map key the Kimi normalizer already reads. */
const OMP_WINDOW_KEYS = new Map([
  ["5h", "limit_5h"],
  ["7d", "limit_7d"],
  ["limit_7d", "limit_7d"],
  ["limit_month_total", "limit_month_total"],
  ["limit_month_code", "limit_month_code"],
]);

type OmpUsageDetail = { used_ratio?: number; reset_time?: string };

export type OmpKimiReading =
  | {
      status: "available";
      usages: Record<string, OmpUsageDetail>;
      fetchedAt: number;
    }
  /** omp, or a Kimi sign-in inside it, is not on this machine. */
  | { status: "missing"; error: string }
  | { status: "failed"; error: string };

export type OmpKimiSource = {
  installed(): Promise<boolean>;
  read(): Promise<OmpKimiReading>;
};

type OmpKimiDependencies = {
  findCommandPath: typeof processUtils.findCommandPath;
  execFileText: typeof processUtils.execFileText;
  now: () => number;
};

export function createOmpKimiSource(
  overrides: Partial<OmpKimiDependencies> = {},
): OmpKimiSource {
  const dependencies: OmpKimiDependencies = {
    findCommandPath: (...args) => processUtils.findCommandPath(...args),
    execFileText: (...args) => processUtils.execFileText(...args),
    now: Date.now,
    ...overrides,
  };

  return {
    async installed() {
      return (await dependencies.findCommandPath(OMP_COMMAND)) !== undefined;
    },
    async read() {
      const commandPath = await dependencies.findCommandPath(OMP_COMMAND);
      if (!commandPath) {
        return { status: "missing", error: "omp_cli_unavailable" };
      }
      let output: string;
      try {
        output = await dependencies.execFileText(
          commandPath,
          OMP_ARGS,
          OMP_TIMEOUT_MS,
          { env: { ...process.env, OMP_SKIP_SETUP: "1" } },
        );
      } catch (error) {
        // The child's own message is dropped: it may name an account.
        return {
          status: "failed",
          error: objectValue(error)?.killed
            ? "omp_usage_timeout"
            : "omp_usage_failed",
        };
      }
      return parseOmpUsage(output, dependencies.now());
    },
  };
}

function parseOmpUsage(output: string, now: number): OmpKimiReading {
  let root: Record<string, unknown> | undefined;
  try {
    root = objectValue(JSON.parse(output));
  } catch {
    root = undefined;
  }
  if (!root || !Array.isArray(root.reports)) {
    return { status: "failed", error: "omp_usage_malformed_json" };
  }

  const report = root.reports.map(objectValue).find(isKimiEntry);
  if (!report) {
    // omp lists a signed-in account whose usage it could not read here.
    const unread =
      Array.isArray(root.accountsWithoutUsage) &&
      root.accountsWithoutUsage.map(objectValue).some(isKimiEntry);
    return unread
      ? { status: "failed", error: "omp_kimi_usage_unavailable" }
      : { status: "missing", error: "omp_kimi_report_missing" };
  }

  const fetchedAt = report.fetchedAt;
  const usages = usagesFromLimits(report.limits);
  if (
    typeof fetchedAt !== "number" ||
    !Number.isFinite(fetchedAt) ||
    !Object.values(usages).some((detail) => detail.used_ratio !== undefined)
  ) {
    return { status: "failed", error: "omp_kimi_usage_invalid" };
  }
  if (now - fetchedAt > OMP_MAX_READING_AGE_MS) {
    return { status: "failed", error: "omp_kimi_usage_outdated" };
  }
  return { status: "available", usages, fetchedAt };
}

/**
 * `7d` and `limit_7d` both describe the week, so the more-used one bounds it,
 * as with the two `/usages` shapes; `limit_7d` wins a tie.
 */
function usagesFromLimits(limits: unknown): Record<string, OmpUsageDetail> {
  const usages: Record<string, OmpUsageDetail> = {};
  for (const rawLimit of Array.isArray(limits) ? limits : []) {
    const limit = objectValue(rawLimit);
    const window = objectValue(limit?.window);
    const windowId = typeof window?.id === "string" ? window.id : "";
    const key = OMP_WINDOW_KEYS.get(windowId);
    if (!key) continue;
    const ratio = objectValue(limit?.amount)?.usedFraction;
    const resetTime = isoTime(window?.resetsAt);
    const detail: OmpUsageDetail = {
      ...(typeof ratio === "number" && Number.isFinite(ratio) && ratio >= 0
        ? { used_ratio: ratio }
        : {}),
      ...(resetTime ? { reset_time: resetTime } : {}),
    };
    const seen = usages[key];
    if (!seen) {
      usages[key] = detail;
      continue;
    }
    const seenRatio = seen.used_ratio ?? -1;
    const nextRatio = detail.used_ratio ?? -1;
    const detailBinds =
      nextRatio > seenRatio ||
      (nextRatio === seenRatio && windowId === "limit_7d");
    usages[key] = detailBinds ? { ...seen, ...detail } : { ...detail, ...seen };
  }
  return usages;
}

function isoTime(value: unknown): string | undefined {
  if (typeof value !== "number") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function isKimiEntry(
  entry: Record<string, unknown> | undefined,
): entry is Record<string, unknown> {
  return entry?.provider === OMP_PROVIDER;
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
