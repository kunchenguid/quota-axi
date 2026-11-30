import { homedir } from "node:os";
import { join } from "node:path";
import { deleteCachedProvider, readCachedGeminiProvider } from "../cache.js";
import { collapseHome, readJsonFile, readJsonFileResult } from "../lib/fs.js";
import { providerFetch, readBoundedResponseBody } from "../lib/http.js";
import { usableLiteralSecret } from "../lib/secret.js";
import {
  clampPercent,
  nowIso,
  parseEpochOrIso,
  percentRemaining,
} from "../lib/time.js";
import type {
  AuthProviderReport,
  ProviderAdapter,
  ProviderOptions,
  ProviderQuota,
  ProviderSource,
  QuotaWindow,
  SourceAttempt,
} from "../types.js";
import { fetchQuota as fetchAntigravityQuota } from "./agy.js";
import {
  failedProvider,
  sourceNames,
  staleUnlessSignOut,
  successProvider,
} from "./common.js";
import {
  delegateCredentialRefresh,
  type RefreshDelegate,
} from "./delegated-refresh.js";
import {
  clearGeminiReadingContextId,
  geminiCacheContextId,
  normalizeGeminiAccountEmail,
  publishGeminiReadingContextId,
} from "./gemini-cache-context.js";

/**
 * Gemini CLI (Gemini Code Assist) quota.
 *
 * The Gemini CLI signs in with Google OAuth and stores the session in
 * `$GEMINI_CLI_HOME/.gemini/oauth_creds.json` (default `~/.gemini`). quota-axi
 * reads that store and asks the same Code Assist endpoints the CLI uses:
 * `loadCodeAssist` resolves the account's Code Assist project, and
 * `retrieveUserQuota` returns one bucket per model.
 *
 * Google has moved the Gemini CLI's individual tier to Antigravity. Such an
 * account's `loadCodeAssist` answer carries no project and marks the tier
 * `UNSUPPORTED_CLIENT`; its Gemini quota is then Antigravity's Gemini group,
 * so quota-axi reports the Gemini windows of a fresh Antigravity reading
 * (read through the `agy` provider's own read-only sources) instead, and only
 * when that reading names the same account the Gemini CLI is signed in to.
 */

export const GEMINI_OAUTH_SOURCE = "oauth-file";
export const GEMINI_ANTIGRAVITY_SOURCE = "antigravity";
export const GEMINI_CODE_ASSIST_BASE_URL =
  "https://cloudcode-pa.googleapis.com/v1internal";

const LABEL = "Gemini";
const REQUEST_TIMEOUT_MS = 15_000;
const USER_AGENT = "GeminiCLI/quota-axi";

export const GEMINI_SIGN_IN_REQUIRED = "Gemini sign-in required";
export const GEMINI_ACCESS_TOKEN_EXPIRED = "Gemini access token expired";
export const GEMINI_TIER_MIGRATED =
  "Gemini CLI tier moved to Antigravity; Antigravity Gemini quota unavailable";
export const GEMINI_ANTIGRAVITY_ACCOUNT_UNVERIFIED =
  "Gemini CLI tier moved to Antigravity; the Antigravity reading could not be tied to the Gemini CLI account";
export const GEMINI_ANTIGRAVITY_ACCOUNT_MISMATCH =
  "Gemini CLI tier moved to Antigravity; Antigravity is signed in to a different account";

/**
 * The Gemini CLI renews an expired access token during startup authentication
 * (`refreshAuth`), rewriting `oauth_creds.json` itself, before it handles any
 * listing flag. `--list-extensions` then prints the installed extensions and
 * exits, ahead of the session and prompt handling that can call a model
 * (`--list-sessions` summarizes an unsummarized previous session first, so it
 * is not used). `--skip-trust` and the trust variable keep an untrusted folder
 * prompt from blocking, and the delegate runs in the Gemini configuration
 * directory rather than whatever project quota-axi was started in.
 */
function geminiCliRefreshDelegate(): RefreshDelegate {
  return {
    source: "gemini-cli-refresh",
    command: "gemini",
    args: ["--skip-trust", "--list-extensions"],
    waitBudgetMs: REQUEST_TIMEOUT_MS,
    env: { GEMINI_CLI_TRUST_WORKSPACE: "true" },
    cwd: geminiConfigDir(),
  };
}

export type GeminiRuntime = {
  /** A read of the `agy` provider, used only for a migrated tier. */
  fetchAntigravityQuota(options: ProviderOptions): Promise<ProviderQuota>;
};

const defaultRuntime: GeminiRuntime = { fetchAntigravityQuota };

export function createGeminiAdapter(
  runtime: GeminiRuntime = defaultRuntime,
): ProviderAdapter {
  return {
    id: "gemini",
    label: LABEL,
    fetchQuota: (options) => fetchQuotaWithRuntime(options, runtime),
    inspectAuth,
  };
}

export const geminiAdapter = createGeminiAdapter();

export function geminiConfigDir(): string {
  const base = process.env.GEMINI_CLI_HOME?.trim() || homedir();
  return join(base, ".gemini");
}

function oauthCredsPath(): string {
  return join(geminiConfigDir(), "oauth_creds.json");
}

function googleAccountsPath(): string {
  return join(geminiConfigDir(), "google_accounts.json");
}

function configuredProjectId(): string | undefined {
  return (
    stringValue(process.env.GOOGLE_CLOUD_PROJECT?.trim()) ??
    stringValue(process.env.GOOGLE_CLOUD_PROJECT_ID?.trim())
  );
}

type GeminiCredentials =
  | { status: "absent" }
  | { status: "invalid"; error: string }
  | {
      status: "resolved";
      accessToken: string;
      expired: boolean;
      /** Refresh-token presence only; its value is never read further. */
      refreshable: boolean;
      email?: string;
    };

function readGeminiCredentials(now = Date.now()): GeminiCredentials {
  const file = readJsonFileResult(oauthCredsPath());
  if (file.status === "missing") return { status: "absent" };
  if (file.status === "invalid")
    return { status: "invalid", error: file.error };
  const raw = objectValue(file.value);
  const accessToken = usableLiteralSecret(raw?.access_token);
  if (!raw || !accessToken) {
    return { status: "invalid", error: "credentials_invalid" };
  }
  const expiry = numberValue(raw.expiry_date);
  const accounts = objectValue(readJsonFile(googleAccountsPath()));
  return {
    status: "resolved",
    accessToken,
    expired: expiry !== undefined && expiry <= now,
    refreshable:
      typeof raw.refresh_token === "string" && raw.refresh_token.length > 0,
    email: stringValue(accounts?.active),
  };
}

export async function inspectAuth(
  _options: ProviderOptions,
): Promise<AuthProviderReport> {
  const credentials = readGeminiCredentials();
  const path = collapseHome(oauthCredsPath());
  switch (credentials.status) {
    case "absent":
      return {
        provider: "gemini",
        sources: [{ source: GEMINI_OAUTH_SOURCE, status: "missing", path }],
      };
    case "invalid":
      return {
        provider: "gemini",
        sources: [
          {
            source: GEMINI_OAUTH_SOURCE,
            status: "invalid",
            path,
            error: credentials.error,
            credentialPresent: true,
          },
        ],
      };
    case "resolved":
      return {
        provider: "gemini",
        sources: [
          {
            source: GEMINI_OAUTH_SOURCE,
            status: credentials.expired ? "expired" : "available",
            path,
            credentialPresent: true,
          },
        ],
      };
  }
}

export async function fetchQuota(
  options: ProviderOptions,
): Promise<ProviderQuota> {
  return fetchQuotaWithRuntime(options, defaultRuntime);
}

export async function fetchQuotaWithRuntime(
  options: ProviderOptions,
  runtime: GeminiRuntime,
): Promise<ProviderQuota> {
  const attempts: SourceAttempt[] = [];
  clearGeminiReadingContextId();
  let credentials = readGeminiCredentials();

  if (credentials.status === "absent") {
    attempts.push({
      source: GEMINI_OAUTH_SOURCE,
      status: "skipped",
      error: "credentials_missing",
    });
    return failure(
      attempts,
      new GeminiFailure("Gemini CLI is not signed in", "absent"),
    );
  }
  if (credentials.status === "invalid") {
    attempts.push({
      source: GEMINI_OAUTH_SOURCE,
      status: "failed",
      error: credentials.error,
      credentialPresent: true,
    });
    return failure(
      attempts,
      new GeminiFailure(
        `Gemini credentials unreadable: ${credentials.error}`,
        "transient",
      ),
    );
  }

  // The account is known before the request, so a failed read can still
  // serve exactly this login's own cached snapshot.
  let contextId = publishContext(credentials);
  let outcome = await attemptCodeAssist(credentials, attempts);

  // Soft expiry the Gemini CLI can fix: hand the rotation back to the CLI that
  // owns the store, then re-read the session it rewrote and try once more.
  if (
    outcome instanceof GeminiFailure &&
    outcome.kind === "rejected" &&
    credentials.expired &&
    credentials.refreshable &&
    options.refreshCredentials
  ) {
    const previousToken = credentials.accessToken;
    const refresh = await delegateCredentialRefresh({
      delegate: geminiCliRefreshDelegate(),
      reread: () => readGeminiCredentials(),
    });
    attempts.push(refresh.attempt);
    if (
      refresh.state?.status === "resolved" &&
      refresh.state.accessToken !== previousToken
    ) {
      credentials = refresh.state;
      contextId = publishContext(credentials);
      outcome = await attemptCodeAssist(credentials, attempts);
    }
  }

  if (outcome instanceof GeminiFailure) {
    if (outcome.kind === "rejected" && credentials.status === "resolved") {
      const soft = credentials.expired && credentials.refreshable;
      return failure(
        attempts,
        soft
          ? new GeminiFailure(GEMINI_ACCESS_TOKEN_EXPIRED, "expired")
          : new GeminiFailure(GEMINI_SIGN_IN_REQUIRED, "rejected"),
        contextId,
      );
    }
    return failure(attempts, outcome, contextId);
  }

  const email =
    credentials.status === "resolved" ? credentials.email : undefined;
  if (outcome.kind === "windows") {
    return successProvider({
      provider: "gemini",
      label: LABEL,
      source: "oauth",
      plan: outcome.plan,
      account: email ? { email } : undefined,
      windows: outcome.windows,
      refreshedAt: nowIso(),
      sourcesTried: sourceNames(attempts),
      attempts,
    });
  }

  return readMigratedTier(options, runtime, attempts, email);
}

/**
 * Publishes the cache identity of the login about to be read, or clears it
 * when the Gemini CLI recorded no active account: with no account there is
 * nothing to tell one login's snapshot from another's, so none is written or
 * served.
 */
function publishContext(
  credentials: Extract<GeminiCredentials, { status: "resolved" }>,
): string | undefined {
  clearGeminiReadingContextId();
  if (!credentials.email) return undefined;
  const contextId = geminiCacheContextId(
    geminiConfigDir(),
    credentials.email,
    configuredProjectId(),
  );
  publishGeminiReadingContextId(contextId);
  return contextId;
}

type CodeAssistOutcome =
  | { kind: "windows"; plan?: string; windows: QuotaWindow[] }
  | { kind: "migrated" }
  | GeminiFailure;

async function attemptCodeAssist(
  credentials: Extract<GeminiCredentials, { status: "resolved" }>,
  attempts: SourceAttempt[],
): Promise<CodeAssistOutcome> {
  try {
    const outcome = await readCodeAssistQuota(credentials.accessToken);
    attempts.push({
      source: GEMINI_OAUTH_SOURCE,
      status: "success",
      credentialPresent: true,
    });
    return outcome;
  } catch (error) {
    const failure =
      error instanceof GeminiFailure
        ? error
        : new GeminiFailure("Gemini quota request failed", "transient");
    attempts.push({
      source: GEMINI_OAUTH_SOURCE,
      status: "failed",
      error: failure.message,
      credentialPresent: true,
      ...(failure.kind === "rejected" ? {} : { degraded: false }),
    });
    return failure;
  }
}

async function readCodeAssistQuota(
  accessToken: string,
): Promise<Exclude<CodeAssistOutcome, GeminiFailure>> {
  const projectId = configuredProjectId();
  const load = objectValue(
    await requestCodeAssistJson("loadCodeAssist", accessToken, {
      ...(projectId ? { cloudaicompanionProject: projectId } : {}),
      metadata: {
        ideType: "IDE_UNSPECIFIED",
        platform: "PLATFORM_UNSPECIFIED",
        pluginType: "GEMINI",
        ...(projectId ? { duetProject: projectId } : {}),
      },
    }),
  );
  const project = stringValue(load?.cloudaicompanionProject) ?? projectId;
  const plan =
    stringValue(objectValue(load?.paidTier)?.name) ??
    stringValue(objectValue(load?.currentTier)?.name);

  if (!project) {
    const ineligible = arrayValue(load?.ineligibleTiers)
      .map(objectValue)
      .filter((entry): entry is Record<string, unknown> => Boolean(entry));
    if (
      ineligible.some(
        (entry) => stringValue(entry.reasonCode) === "UNSUPPORTED_CLIENT",
      )
    ) {
      return { kind: "migrated" };
    }
    throw new GeminiFailure(
      "Gemini Code Assist project unavailable; set GOOGLE_CLOUD_PROJECT",
      "unconfigured",
    );
  }

  const windows = normalizeCodeAssistQuota(
    await requestCodeAssistJson("retrieveUserQuota", accessToken, { project }),
  );
  if (windows.length === 0) {
    throw new GeminiFailure(
      "Gemini Code Assist returned no quota buckets",
      "transient",
    );
  }
  return { kind: "windows", plan, windows };
}

async function readMigratedTier(
  options: ProviderOptions,
  runtime: GeminiRuntime,
  attempts: SourceAttempt[],
  email: string | undefined,
): Promise<ProviderQuota> {
  let antigravity: ProviderQuota | undefined;
  try {
    antigravity = await runtime.fetchAntigravityQuota(options);
  } catch {
    antigravity = undefined;
  }
  const unavailable = (
    error: string,
    message: string = GEMINI_TIER_MIGRATED,
  ): ProviderQuota => {
    attempts.push({
      source: GEMINI_ANTIGRAVITY_SOURCE,
      status: "failed",
      error,
      degraded: false,
    });
    return failure(attempts, new GeminiFailure(message, "unconfigured"));
  };
  if (!antigravity) return unavailable("antigravity_unavailable");
  if (antigravity.state.status !== "fresh" || antigravity.state.stale) {
    return unavailable(antigravity.state.error ?? "antigravity_unavailable");
  }
  // Antigravity keeps its own sign-in. Its windows are this Gemini account's
  // quota only when both tools name the same account; a reading that names no
  // account (the `agy -p "/quota"` response does not) proves nothing either way.
  const antigravityEmail = antigravity.account?.email;
  if (!email || !antigravityEmail) {
    return unavailable(
      "antigravity_account_unverified",
      GEMINI_ANTIGRAVITY_ACCOUNT_UNVERIFIED,
    );
  }
  if (
    normalizeGeminiAccountEmail(email) !==
    normalizeGeminiAccountEmail(antigravityEmail)
  ) {
    return unavailable(
      "antigravity_account_mismatch",
      GEMINI_ANTIGRAVITY_ACCOUNT_MISMATCH,
    );
  }
  const windows = geminiWindowsFromAntigravity(antigravity.windows);
  if (windows.length === 0) return unavailable("antigravity_no_gemini_windows");
  attempts.push({ source: GEMINI_ANTIGRAVITY_SOURCE, status: "success" });
  const source: ProviderSource =
    antigravity.source === "cli-rpc" ? "cli-rpc" : "cli";
  return successProvider({
    provider: "gemini",
    label: LABEL,
    source,
    plan: antigravity.plan,
    account: { email },
    windows,
    refreshedAt: antigravity.state.refreshedAt ?? nowIso(),
    sourcesTried: sourceNames(attempts),
    attempts,
  });
}

/** Prefix of an Antigravity model-config window carried into a Gemini reading. */
export const GEMINI_ANTIGRAVITY_MODEL_PREFIX = "antigravity_model:";

/**
 * Antigravity's Gemini group, renamed onto the Gemini provider's own window
 * ids: `gemini_5h` and `gemini_weekly` become `five_hour` and `weekly`. Other
 * Gemini buckets (such as `gemini_argon_weekly`) keep their Antigravity ids.
 * Antigravity's fallback `model:*gemini*` model-config windows become
 * `antigravity_model:*`: the `model:` namespace of a Gemini reading belongs to
 * Code Assist buckets, whose per-model meaning `retrieveUserQuota` establishes,
 * and Antigravity leaves its own model-config windows unresolved. Claude/GPT
 * windows are not Gemini quota.
 */
export function geminiWindowsFromAntigravity(
  windows: readonly QuotaWindow[],
): QuotaWindow[] {
  const result: QuotaWindow[] = [];
  for (const window of windows) {
    if (window.id === "gemini_5h") {
      result.push({ ...window, id: "five_hour" });
    } else if (window.id === "gemini_weekly") {
      result.push({ ...window, id: "weekly" });
    } else if (window.id.startsWith("gemini_")) {
      result.push({ ...window });
    } else if (window.id.startsWith("model:") && window.id.includes("gemini")) {
      result.push({
        ...window,
        id: `${GEMINI_ANTIGRAVITY_MODEL_PREFIX}${window.id.slice("model:".length)}`,
      });
    }
  }
  return result;
}

/**
 * One `model:<modelId>` window per Code Assist bucket, carrying only the
 * remaining fraction and reset the bucket reports. The payload states no cycle
 * length, so none is invented. A model reported more than once (one bucket per
 * token type) keeps its most-used bucket, so headroom is never overstated.
 * A bucket with no `remainingFraction` is no reading, not zero: Gemini CLI
 * 0.64.0 itself skips a bucket when `remainingFraction == null` and handles an
 * explicit 0 separately, so an absent fraction is never turned into 0%.
 */
export function normalizeCodeAssistQuota(raw: unknown): QuotaWindow[] {
  const byModel = new Map<string, QuotaWindow>();
  for (const entry of arrayValue(objectValue(raw)?.buckets)) {
    const bucket = objectValue(entry);
    if (!bucket) continue;
    const modelId = stringValue(bucket.modelId);
    const remaining = numberValue(bucket.remainingFraction);
    if (!modelId || remaining === undefined) continue;
    const percentUsed = clampPercent((1 - clampFraction(remaining)) * 100);
    const window: QuotaWindow = {
      id: `model:${modelId}`,
      label: modelId,
      kind: "model",
      percentUsed,
      percentRemaining: percentRemaining(percentUsed),
    };
    const resetsAt = parseEpochOrIso(bucket.resetTime);
    if (resetsAt) window.resetsAt = resetsAt;
    const existing = byModel.get(modelId);
    if (!existing || (existing.percentUsed ?? 0) < percentUsed) {
      byModel.set(modelId, window);
    }
  }
  return [...byModel.values()];
}

async function requestCodeAssistJson(
  method: string,
  accessToken: string,
  body: unknown,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await providerFetch(
        `${GEMINI_CODE_ASSIST_BASE_URL}:${method}`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
            Accept: "application/json",
            "User-Agent": USER_AGENT,
          },
          body: JSON.stringify(body),
          redirect: "manual",
          signal: controller.signal,
        },
      );
    } catch {
      throw new GeminiFailure(
        controller.signal.aborted
          ? "Gemini quota request timed out"
          : "Gemini quota endpoint unreachable",
        "transient",
      );
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      // Only a 401 is an authentication verdict; a 403 can be network policy.
      if (response.status === 401) {
        throw new GeminiFailure(GEMINI_SIGN_IN_REQUIRED, "rejected");
      }
      if (response.status === 429) {
        throw new GeminiFailure(
          "Gemini quota endpoint rate limited",
          "rate_limited",
        );
      }
      throw new GeminiFailure(
        `Gemini quota endpoint returned HTTP ${response.status}`,
        "transient",
      );
    }
    const bytes = await readBoundedResponseBody(
      response,
      controller.signal,
      (code) => new GeminiFailure(`Gemini quota response ${code}`, "transient"),
    );
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw new GeminiFailure(
        "Gemini quota endpoint returned invalid JSON",
        "transient",
      );
    }
  } finally {
    clearTimeout(timer);
  }
}

function failure(
  attempts: SourceAttempt[],
  error: GeminiFailure,
  contextId?: string,
): ProviderQuota {
  const sourcesTried = sourceNames(attempts);
  // A rejected stored-valid token proves the cached login gone; a transient
  // failure or soft expiry may still serve stale. Only a snapshot stamped with
  // this same home, account, and project is this login's to serve or retire.
  // A caller that passes no identity (an absent or unreadable store, a tier
  // moved to Antigravity) neither serves nor retires anything.
  const signOut = error.kind === "absent" || error.kind === "rejected";
  const cached = contextId ? readCachedGeminiProvider(contextId) : undefined;
  const stale = staleUnlessSignOut(
    cached,
    error.message,
    sourcesTried,
    attempts,
    {
      definitive: signOut,
      retire: () => {
        if (cached) deleteCachedProvider("gemini");
      },
    },
  );
  if (stale) {
    return error.kind === "expired"
      ? {
          ...stale,
          state: {
            ...stale.state,
            authStatus: "expired_refreshable",
            reason: "credentials_expired",
          },
        }
      : stale;
  }
  const provider = failedProvider({
    provider: "gemini",
    label: LABEL,
    status: statusFor(error),
    error: error.message,
    sourcesTried,
    attempts,
  });
  if (error.kind === "expired") {
    provider.state.authStatus = "expired_refreshable";
    provider.state.reason = "credentials_expired";
  } else if (error.kind === "rejected") {
    provider.state.authStatus = "unusable";
  }
  return provider;
}

function statusFor(error: GeminiFailure): ProviderQuota["state"]["status"] {
  switch (error.kind) {
    case "rejected":
      return "auth_required";
    case "rate_limited":
      return "rate_limited";
    case "transient":
      return "error";
    case "absent":
    case "expired":
    case "unconfigured":
      return "unavailable";
  }
}

class GeminiFailure extends Error {
  constructor(
    message: string,
    readonly kind:
      | "absent"
      | "rejected"
      | "expired"
      | "rate_limited"
      | "unconfigured"
      | "transient",
  ) {
    super(message);
  }
}

function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}
