import { providerFetch } from "../lib/http.js";
import type {
  AuthProviderReport,
  ProviderAdapter,
  ProviderQuota,
  SourceAttempt,
} from "../types.js";
import { failedProvider, sourceNames, successProvider } from "./common.js";
import {
  credentialCandidates,
  type EnvPiCredentialResolution,
  type EnvPiCredentialSources,
  errorCode,
  inspectEnvPiAuth,
  KeyEndpointError,
  type KeyCredentialFailure,
  keyCredentialFailure,
  preferCredentialFailure,
  preferRemoteAuthFailure,
  requestKeyEndpoint,
  resolveEnvPiCredentials,
  statusFromRequestError,
} from "./env-pi-credential.js";

export const QWEN_MODELS_URL =
  "https://token-plan.maas.qwencloudapi.com/compatible-mode/v1/models";
export const QWEN_PI_SOURCE = "pi:qwen";
export const QWEN_ENV_SOURCE = "env:QWENCLOUD_TOKEN_PLAN_API_KEY";

const LABEL = "QwenCloud Token Plan";
const DEADLINE_MS = 15_000;

const QWEN_SOURCES: EnvPiCredentialSources = {
  envVar: "QWENCLOUD_TOKEN_PLAN_API_KEY",
  envSource: QWEN_ENV_SOURCE,
  piProviderId: "qwen",
  piSource: QWEN_PI_SOURCE,
};

type Dependencies = {
  credential: () => EnvPiCredentialResolution | EnvPiCredentialResolution[];
  fetch: typeof globalThis.fetch;
  now: () => number;
  deadlineMs: number;
};

type CatalogueModel = {
  id?: unknown;
};

export function resolveQwenCredentials(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  path?: string,
): EnvPiCredentialResolution[] {
  return resolveEnvPiCredentials(QWEN_SOURCES, environment, path);
}

/**
 * Normalize the OpenAI-compatible catalogue payload (`{ data: [{ id }] }`)
 * into the live model-id list. The compatible-mode gateway exposes no usage
 * or quota route (measured 2026-12-15: `models` answers 401 unauthenticated
 * while `usage`, `dashboard/billing/usage`, `quota` and `subscription` all
 * answer 404), so no percent, reset, or spend field is ever asserted from it.
 */
export function normalizeQwenCatalogue(payload: unknown): {
  modelIds: string[];
} {
  if (typeof payload !== "object" || payload === null) {
    throw new Error("qwen_catalogue_malformed_json");
  }
  const data = (payload as { data?: unknown }).data;
  if (!Array.isArray(data)) throw new Error("qwen_catalogue_malformed_json");
  const modelIds: string[] = [];
  const seen = new Set<string>();
  for (const entry of data as CatalogueModel[]) {
    if (
      typeof entry !== "object" ||
      entry === null ||
      typeof (entry as CatalogueModel).id !== "string" ||
      !((entry as CatalogueModel).id as string).trim()
    ) {
      throw new Error("qwen_catalogue_malformed_json");
    }
    const id = (entry as CatalogueModel).id as string;
    if (seen.has(id)) continue;
    seen.add(id);
    modelIds.push(id);
  }
  if (modelIds.length === 0) throw new Error("qwen_catalogue_empty");
  return { modelIds };
}

export function createQwenAdapter(
  overrides: Partial<Dependencies> = {},
): ProviderAdapter {
  const dependencies: Dependencies = {
    credential: () => resolveQwenCredentials(),
    fetch: providerFetch,
    now: Date.now,
    deadlineMs: DEADLINE_MS,
    ...overrides,
  };
  return {
    id: "qwen",
    label: LABEL,
    fetchQuota: () => fetchQuota(dependencies),
    inspectAuth: () => inspectAuth(dependencies),
  };
}

export const qwenAdapter = createQwenAdapter();

async function fetchQuota(dependencies: Dependencies): Promise<ProviderQuota> {
  const attempts: SourceAttempt[] = [];
  let finalFailure: KeyCredentialFailure | undefined;
  for (const resolution of credentialCandidates(dependencies.credential)) {
    if (resolution.status !== "available") {
      const failure = keyCredentialFailure("qwen", resolution);
      attempts.push({
        source: resolution.source,
        status: resolution.status === "missing" ? "skipped" : "failed",
        error: failure.error,
        ...(resolution.status === "invalid" || resolution.status === "error"
          ? { credentialPresent: true }
          : {}),
      });
      finalFailure = preferCredentialFailure(finalFailure, failure);
      continue;
    }

    try {
      const payload = await requestKeyEndpoint(
        QWEN_MODELS_URL,
        resolution.key,
        dependencies.fetch,
        dependencies.deadlineMs,
      );
      const normalized = normalizeQwenCatalogue(payload);
      attempts.push({ source: resolution.source, status: "success" });

      return successProvider({
        provider: "qwen",
        label: LABEL,
        source: "api",
        windows: normalized.modelIds.map((id) => ({
          id: `model:${id}`,
          label: id,
          kind: "model" as const,
        })),
        refreshedAt: new Date(dependencies.now()).toISOString(),
        sourcesTried: sourceNames(attempts),
        attempts,
      });
    } catch (error) {
      const code = errorCode(error);
      attempts.push({
        source: resolution.source,
        status: "failed",
        error: code,
      });
      if (code === "provider_auth_rejected") {
        finalFailure = preferRemoteAuthFailure(finalFailure, code);
        continue;
      }
      return failedProvider({
        provider: "qwen",
        label: LABEL,
        status: statusFromRequestError(code),
        error: code,
        source: "unavailable",
        retryAfter:
          error instanceof KeyEndpointError ? error.retryAfter : undefined,
        sourcesTried: sourceNames(attempts),
        attempts,
      });
    }
  }

  const failure = finalFailure ?? {
    status: "auth_required" as const,
    error: "qwen_credential_unavailable",
  };
  return failedProvider({
    provider: "qwen",
    label: LABEL,
    status: failure.status,
    error: failure.error,
    source: "unavailable",
    sourcesTried: sourceNames(attempts),
    attempts,
  });
}

async function inspectAuth(
  dependencies: Dependencies,
): Promise<AuthProviderReport> {
  return inspectEnvPiAuth("qwen", credentialCandidates(dependencies.credential));
}
