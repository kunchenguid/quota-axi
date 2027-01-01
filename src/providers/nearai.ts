import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { providerFetch, readBoundedResponseBody } from "../lib/http.js";
import { usableLiteralSecret } from "../lib/secret.js";
import { retryAfterToIso } from "../lib/time.js";
import type {
  AuthProviderReport,
  AuthSourceReport,
  ProviderAdapter,
  ProviderOptions,
  ProviderQuota,
  ProviderStatus,
  SourceAttempt,
} from "../types.js";
import { VERSION } from "../version.js";
import { failedProvider, sourceNames, successProvider } from "./common.js";
import {
  delegateCredentialRefresh,
  type RefreshDelegate,
} from "./delegated-refresh.js";

/**
 * NEAR AI Cloud Platform prepaid credit balance.
 *
 * Cloud Platform serves balance (`GET /v1/organizations/{id}/usage/balance`)
 * only to a signed-in session access token, never to an inference `sk-` API
 * key. A local session keeper (`near-ai-session`) owns that session and its
 * single-use rotating refresh token; quota-axi only reads the stored
 * `accessToken` and `organizationId` from the session file and delegates any
 * renewal to `near-ai-session refresh`, which owns rotation and writes the
 * store back. quota-axi never reads a refresh token's value and never writes
 * the session file.
 */
export const NEAR_AI_CLOUD_PLATFORM = "https://cloud-platform.near.ai";
export const NEAR_AI_SESSION_SOURCE = "session-file";
export const NEAR_AI_SESSION_ENV = "NEAR_AI_SESSION_FILE";
export const NEAR_AI_REFRESH_SOURCE = "near-ai-session-refresh";
export const NEAR_AI_REFRESH_COMMAND = "near-ai-session";
export const NEAR_AI_SESSION_LOGIN_REMEDY = "near-ai-session login";
export const NEAR_AI_SESSION_REFRESH_REMEDY = "near-ai-session refresh";

const LABEL = "NEAR AI";
const OPERATION_DEADLINE_MS = 15_000;
/** Lock wait + bounded HTTP refresh inside the keeper fit inside this budget. */
const REFRESH_WAIT_BUDGET_MS = 45_000;
const USER_AGENT = `quota-axi/${VERSION}`;

export type NearAiSessionResolution =
  | { status: "absent"; path: string }
  | { status: "read_error"; path: string; error: string }
  | { status: "structurally_invalid"; path: string; error: string }
  | {
      status: "resolved";
      path: string;
      accessToken: string;
      organizationId?: string;
      refreshTokenPresent: boolean;
      storedExpired: boolean;
    };

type Dependencies = {
  resolveSession: () => NearAiSessionResolution;
  fetch: typeof providerFetch;
  now: () => number;
  deadlineMs: number;
};

type RequestOutcome =
  | { ok: true; body: unknown }
  | { ok: false; status: number; error: string; retryAfter?: string };

export function defaultNearAiSessionPath(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const override = environment[NEAR_AI_SESSION_ENV]?.trim();
  if (override) return resolve(override);
  const xdg = environment.XDG_CONFIG_HOME?.trim();
  const base = xdg ? xdg : join(homedir(), ".config");
  return join(base, "near-ai", "session.json");
}

export function resolveNearAiSession(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  nowMs: number = Date.now(),
  sessionPath: string = defaultNearAiSessionPath(environment),
): NearAiSessionResolution {
  let text: string;
  try {
    text = readFileSync(sessionPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      return { status: "absent", path: sessionPath };
    }
    return {
      status: "read_error",
      path: sessionPath,
      error: "near_ai_session_unreadable",
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      status: "structurally_invalid",
      path: sessionPath,
      error: "near_ai_session_invalid_json",
    };
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      status: "structurally_invalid",
      path: sessionPath,
      error: "near_ai_session_invalid_shape",
    };
  }

  const record = raw as Record<string, unknown>;
  // Presence-only check on refreshToken; its value is never retained.
  const refreshTokenPresent =
    typeof record.refreshToken === "string" &&
    record.refreshToken.trim().length > 0;
  const accessToken = usableLiteralSecret(record.accessToken);
  if (accessToken === undefined) {
    return {
      status: "structurally_invalid",
      path: sessionPath,
      error: "near_ai_access_token_unusable",
    };
  }

  const organizationId =
    typeof record.organizationId === "string" &&
    record.organizationId.trim().length > 0
      ? record.organizationId.trim()
      : undefined;
  const expiresAt =
    typeof record.expiresAt === "string"
      ? Date.parse(record.expiresAt)
      : Number.NaN;
  const storedExpired = Number.isFinite(expiresAt) && expiresAt <= nowMs;

  return {
    status: "resolved",
    path: sessionPath,
    accessToken,
    ...(organizationId ? { organizationId } : {}),
    refreshTokenPresent,
    storedExpired,
  };
}

export function createNearAiAdapter(
  overrides: Partial<Dependencies> = {},
): ProviderAdapter {
  const now = overrides.now ?? Date.now;
  const dependencies: Dependencies = {
    fetch: providerFetch,
    now,
    deadlineMs: OPERATION_DEADLINE_MS,
    ...overrides,
    resolveSession:
      overrides.resolveSession ??
      (() => resolveNearAiSession(process.env, now())),
  };
  return {
    id: "nearai",
    label: LABEL,
    fetchQuota: (options) => fetchQuota(dependencies, options),
    inspectAuth: () => Promise.resolve(inspectAuth(dependencies)),
  };
}

export const nearaiAdapter = createNearAiAdapter();

function inspectAuth(dependencies: Dependencies): AuthProviderReport {
  const resolution = dependencies.resolveSession();
  let source: AuthSourceReport;
  switch (resolution.status) {
    case "absent":
      source = {
        source: NEAR_AI_SESSION_SOURCE,
        path: resolution.path,
        status: "missing",
      };
      break;
    case "read_error":
      source = {
        source: NEAR_AI_SESSION_SOURCE,
        path: resolution.path,
        status: "error",
        error: resolution.error,
        credentialPresent: true,
      };
      break;
    case "structurally_invalid":
      source = {
        source: NEAR_AI_SESSION_SOURCE,
        path: resolution.path,
        status: "invalid",
        error: resolution.error,
        credentialPresent: true,
      };
      break;
    case "resolved":
      source = {
        source: NEAR_AI_SESSION_SOURCE,
        path: resolution.path,
        status: resolution.storedExpired ? "expired" : "available",
        credentialPresent: true,
        ...(resolution.storedExpired ? { error: "access_token_expired" } : {}),
      };
      break;
  }
  return { provider: "nearai", sources: [source] };
}

type BalanceAttempt =
  | { kind: "success"; remainingUsd: number }
  | { kind: "rejected"; error: string }
  | {
      kind: "failed";
      status: ProviderStatus;
      error: string;
      retryAfter?: string;
    };

async function attemptBalance(
  resolution: Extract<NearAiSessionResolution, { status: "resolved" }>,
  dependencies: Dependencies,
): Promise<BalanceAttempt> {
  let organizationId = resolution.organizationId;
  if (organizationId === undefined) {
    const listed = await getJson(
      `${NEAR_AI_CLOUD_PLATFORM}/v1/organizations`,
      resolution.accessToken,
      dependencies,
    );
    if (!listed.ok) {
      if (listed.status === 401) {
        return { kind: "rejected", error: "provider_auth_rejected" };
      }
      return httpFailure(listed);
    }
    const root = objectValue(listed.body);
    const list = Array.isArray(root?.organizations) ? root.organizations : [];
    const active = list
      .map(objectValue)
      .filter(
        (org): org is Record<string, unknown> =>
          org !== undefined &&
          typeof org.id === "string" &&
          org.id.length > 0 &&
          org.is_active !== false,
      )
      .map((org) => org.id as string);
    if (active.length !== 1) {
      return {
        kind: "failed",
        status: "error",
        error: "near_ai_organization_unresolved",
      };
    }
    organizationId = active[0];
  }

  const balance = await getJson(
    `${NEAR_AI_CLOUD_PLATFORM}/v1/organizations/${encodeURIComponent(organizationId)}/usage/balance`,
    resolution.accessToken,
    dependencies,
  );
  if (!balance.ok) {
    if (balance.status === 401) {
      return { kind: "rejected", error: "provider_auth_rejected" };
    }
    return httpFailure(balance);
  }

  const body = objectValue(balance.body);
  const nanoRemaining =
    typeof body?.remaining === "number" && Number.isFinite(body.remaining)
      ? body.remaining
      : undefined;
  if (nanoRemaining === undefined) {
    return {
      kind: "failed",
      status: "error",
      error: "near_ai_balance_remaining_missing",
    };
  }
  // Balances arrive as integer nano-USD (10^-9 USD); publish USD unchanged.
  return { kind: "success", remainingUsd: nanoRemaining / 1_000_000_000 };
}

function httpFailure(result: {
  status: number;
  error: string;
  retryAfter?: string;
}): BalanceAttempt {
  if (result.status === 429) {
    return {
      kind: "failed",
      status: "rate_limited",
      error: "provider_rate_limited",
      ...(result.retryAfter ? { retryAfter: result.retryAfter } : {}),
    };
  }
  if (result.status === 0) {
    return {
      kind: "failed",
      status: "unavailable",
      error: result.error,
    };
  }
  // 403 is non-definitive here: Cloudflare/WAF denials use 403 too.
  return {
    kind: "failed",
    status: "unavailable",
    error: `provider_error:${result.status}`,
  };
}

async function getJson(
  url: string,
  accessToken: string,
  dependencies: Dependencies,
): Promise<RequestOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), dependencies.deadlineMs);
  try {
    const response = await dependencies.fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      credentials: "omit",
      redirect: "manual",
      signal: controller.signal,
    });
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      return {
        ok: false,
        status: response.status,
        error: `provider_error:${response.status}`,
        retryAfter: retryAfterToIso(response.headers.get("retry-after")),
      };
    }
    const bytes = await readBoundedResponseBody(
      response,
      controller.signal,
      (code) => new Error(code),
    );
    let body: unknown;
    try {
      body = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      return { ok: false, status: 0, error: "invalid_json" };
    }
    return { ok: true, body };
  } catch (error) {
    if (controller.signal.aborted) {
      return { ok: false, status: 0, error: "provider_timeout" };
    }
    const message = error instanceof Error ? error.message : "";
    return {
      ok: false,
      status: 0,
      error:
        message === "response_too_large" ||
        message === "response_size_unverifiable"
          ? message
          : "network_unavailable",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchQuota(
  dependencies: Dependencies,
  options: ProviderOptions,
): Promise<ProviderQuota> {
  const attempts: SourceAttempt[] = [];
  let resolution = dependencies.resolveSession();

  if (resolution.status !== "resolved") {
    return unresolvedFailure(resolution, attempts);
  }

  let outcome = await attemptBalance(resolution, dependencies);
  pushBalanceAttempt(attempts, outcome);
  if (outcome.kind === "success")
    return freshResult(outcome, dependencies, attempts);

  if (outcome.kind === "rejected") {
    // Another holder may already have rewritten the store; re-read before
    // deciding whether any delegated refresh is needed.
    const reread = dependencies.resolveSession();
    if (
      reread.status === "resolved" &&
      reread.accessToken !== resolution.accessToken
    ) {
      resolution = reread;
      outcome = await attemptBalance(resolution, dependencies);
      pushBalanceAttempt(attempts, outcome);
      if (outcome.kind === "success") {
        return freshResult(outcome, dependencies, attempts);
      }
    } else if (
      options.refreshCredentials &&
      options.credentialMode !== "profile-only" &&
      resolution.refreshTokenPresent &&
      resolution.storedExpired
    ) {
      const delegate: RefreshDelegate = {
        source: NEAR_AI_REFRESH_SOURCE,
        command: NEAR_AI_REFRESH_COMMAND,
        args: ["refresh"],
        waitBudgetMs: REFRESH_WAIT_BUDGET_MS,
      };
      const delegated = await delegateCredentialRefresh({
        delegate,
        reread: () => dependencies.resolveSession(),
      });
      attempts.push(delegated.attempt);
      if (delegated.state?.status === "resolved") {
        resolution = delegated.state;
        outcome = await attemptBalance(resolution, dependencies);
        pushBalanceAttempt(attempts, outcome);
        if (outcome.kind === "success") {
          return freshResult(outcome, dependencies, attempts);
        }
      }
    }
  }

  if (outcome.kind === "failed") {
    return failedProvider({
      provider: "nearai",
      label: LABEL,
      status: outcome.status,
      error: outcome.error,
      source: "unavailable",
      ...(outcome.retryAfter ? { retryAfter: outcome.retryAfter } : {}),
      sourcesTried: sourceNames(attempts),
      attempts,
    });
  }

  return rejectedFailure(resolution, attempts);
}

function pushBalanceAttempt(
  attempts: SourceAttempt[],
  outcome: BalanceAttempt,
): void {
  if (outcome.kind === "success") {
    attempts.push({ source: NEAR_AI_SESSION_SOURCE, status: "success" });
    return;
  }
  attempts.push({
    source: NEAR_AI_SESSION_SOURCE,
    status: "failed",
    error: outcome.error,
    credentialPresent: true,
  });
}

function freshResult(
  outcome: Extract<BalanceAttempt, { kind: "success" }>,
  dependencies: Dependencies,
  attempts: SourceAttempt[],
): ProviderQuota {
  return successProvider({
    provider: "nearai",
    label: LABEL,
    source: "api",
    windows: [],
    credits: { remaining: outcome.remainingUsd, unit: "usd" },
    refreshedAt: new Date(dependencies.now()).toISOString(),
    sourcesTried: sourceNames(attempts),
    attempts,
  });
}

function unresolvedFailure(
  resolution: Exclude<NearAiSessionResolution, { status: "resolved" }>,
  attempts: SourceAttempt[],
): ProviderQuota {
  if (resolution.status === "absent") {
    attempts.push({ source: NEAR_AI_SESSION_SOURCE, status: "skipped" });
    return failedProvider({
      provider: "nearai",
      label: LABEL,
      status: "auth_required",
      error: "near_ai_session_missing",
      source: "unavailable",
      sourcesTried: sourceNames(attempts),
      attempts,
    });
  }

  const base = failedProvider({
    provider: "nearai",
    label: LABEL,
    status:
      resolution.status === "read_error" ? "unavailable" : "auth_required",
    error: resolution.error,
    source: "unavailable",
    sourcesTried: sourceNames(attempts),
    attempts: [
      {
        source: NEAR_AI_SESSION_SOURCE,
        status: resolution.status === "read_error" ? "skipped" : "failed",
        error: resolution.error,
        credentialPresent: true,
        ...(resolution.status === "read_error" ? { degraded: true } : {}),
      },
    ],
  });
  return {
    ...base,
    state: {
      ...base.state,
      authStatus: "unusable",
      remedyCommand: NEAR_AI_SESSION_LOGIN_REMEDY,
    },
  };
}

function rejectedFailure(
  resolution: Extract<NearAiSessionResolution, { status: "resolved" }>,
  attempts: SourceAttempt[],
): ProviderQuota {
  const base = failedProvider({
    provider: "nearai",
    label: LABEL,
    status: resolution.refreshTokenPresent ? "unavailable" : "auth_required",
    error: resolution.refreshTokenPresent
      ? "NEAR AI access token expired"
      : "NEAR AI sign-in required",
    source: "unavailable",
    sourcesTried: sourceNames(attempts),
    attempts,
  });
  // An expired-refreshable remedy retries the non-interactive refresh; the
  // keeper itself directs the user to `near-ai-session login` when `rt_` is
  // definitively dead (HTTP 401), never for a transient failure.
  const remedyCommand = resolution.refreshTokenPresent
    ? NEAR_AI_SESSION_REFRESH_REMEDY
    : NEAR_AI_SESSION_LOGIN_REMEDY;

  return {
    ...base,
    state: {
      ...base.state,
      authStatus: resolution.refreshTokenPresent
        ? "expired_refreshable"
        : "unusable",
      ...(resolution.refreshTokenPresent
        ? { reason: "credentials_expired" as const }
        : {}),
      remedyCommand,
    },
  };
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return value as Record<string, unknown>;
}
