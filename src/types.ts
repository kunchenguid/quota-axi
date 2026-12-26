export type ProviderId =
  | "claude"
  | "codex"
  | "cursor"
  | "copilot"
  | "grok"
  | "kimi"
  | "zai"
  | "agy"
  | "alibaba"
  | "opencode-go"
  | "commandcode"
  | "minimax"
  | "mimo"
  | "deepseek"
  | "openrouter"
  | "elevenlabs"
  | "devin"
  | "muse"
  | "higgsfield";

export const PROVIDER_IDS = [
  "claude",
  "codex",
  "cursor",
  "copilot",
  "grok",
  "kimi",
  "zai",
  "agy",
  "alibaba",
  "opencode-go",
  "commandcode",
  "minimax",
  "mimo",
  "deepseek",
  "openrouter",
  "elevenlabs",
  "devin",
  "muse",
  "higgsfield",
] as const satisfies readonly ProviderId[];

export type ProviderSource =
  | "magpie"
  | "oauth"
  | "pi:openai-codex"
  | `pi:openai-codex-${string}`
  | "cli-rpc"
  | "cli"
  | "api"
  | "web"
  | "cache"
  | "unavailable";

export type ProviderStatus =
  | "fresh"
  | "stale"
  | "unavailable"
  | "auth_required"
  | "rate_limited"
  | "error";

/**
 * Machine-readable local auth usability, distinct from quota freshness.
 * Callers must not infer logout from provider status alone when this is set.
 */
export type ProviderAuthStatus = "usable" | "expired_refreshable" | "unusable";

export type ProviderStateReason =
  | "keychain_access_required"
  | "credentials_expired"
  | "inference_opt_in_required"
  /**
   * A successful read of an active plan whose vendor response has not
   * reported its usage windows yet (Muse omits them until the account's first
   * use in a new window): the empty `windows` is the vendor's answer, not a
   * failed read, and not a plan without windows. `plan` names the plan.
   */
  | "usage_not_yet_reported";

export type QuotaPaceStatus = "ahead" | "on_pace" | "behind" | "unknown";

export type QuotaPaceReason =
  | "stale"
  | "missing_usage"
  | "missing_cycle"
  | "invalid_cycle"
  | "future_cycle_start"
  | "expired_reset"
  | "unsupported_period";

export type QuotaPace = {
  status: QuotaPaceStatus;
  /** Present only when status is unknown. */
  reason?: QuotaPaceReason;
  /** 100 * (resetsAt - generatedAt) / cycleDuration. */
  timeRemainingPercent?: number;
  /** 100 * (generatedAt - cycleStart) / cycleDuration. */
  elapsedPercent?: number;
  /**
   * percentRemaining - timeRemainingPercent.
   * Negative means usage is ahead of the reset clock (burning faster than linear).
   * Positive means usage is behind the reset clock.
   */
  reservePercentPoints?: number;
  /** percentUsed / elapsedPercent when elapsedPercent > 0. */
  burnMultiple?: number;
  /** Linear cycle-average exhaustion timestamp when defined. */
  projectedExhaustedAt?: string;
  projectionConfidence?: "early" | "established";
  cycleBasis?: "starts_at_resets_at" | "window_seconds";
  cycleSeconds?: number;
};

export type EffectiveRunway = {
  /**
   * `through_reset` means every authoritative bounding window's current-cycle
   * observation reaches its own reset before exhaustion. It is not a finite
   * exhaustion deadline. `unknown` preserves uncertainty rather than deriving
   * a synthetic scope reset from windows with different cycles.
   */
  status:
    | "exhausted_now"
    | "projected_exhaustion"
    | "through_reset"
    | "unknown";
  /** Present for `exhausted_now` and `projected_exhaustion`, never negative. */
  usableRunwaySeconds?: number;
  /** Present for a finite exhaustion result when the snapshot clock is valid. */
  projectedExhaustedAt?: string;
  /** The authoritative bound responsible for a finite effective result. */
  limitingWindowId?: string;
  /** Present for cycle-average projected results, including `through_reset`. */
  projectionConfidence?: "early" | "established";
  /** Bounds that prevent a sound aggregate conclusion when status is `unknown`. */
  unmeasurableWindowIds?: string[];
};

export type EffectivePaceSummary = {
  /**
   * Aggregate across every bounding window for this scope.
   * `worstReservePercentPoints` is the most negative (most ahead) signed reserve
   * among windows with known pace; it is not a routing score.
   */
  status: "ahead" | "on_pace" | "behind" | "mixed" | "unknown";
  aheadWindowIds?: string[];
  behindWindowIds?: string[];
  onPaceWindowIds?: string[];
  unknownWindowIds?: string[];
  worstReservePercentPoints?: number;
  worstReserveWindowId?: string;
};

/**
 * Published field name of the per-scope selection scalar. Declared once so the
 * scalar can be renamed in a single line without touching call sites.
 */
export const SELECTION_SCALAR_KEY = "spendPriority";

/**
 * Advisory per-scope selection data derived only from already-reported windows.
 *
 * When `status` is `known`, the scalar keyed by `SELECTION_SCALAR_KEY` is the
 * cycle-weighted mean, across the scope's bounding windows, of
 * `percentRemaining / timeRemainingPercent - burnMultiple`, clamped to
 * [-100, 100]. Each term is the percentage points of paid allowance projected
 * to reach reset unused, expressed per point of remaining cycle time. Positive
 * means the scope is on track to forfeit allowance, `0` is exact utilization,
 * and negative means it is overdrawn against the reset clock. At
 * `burnMultiple` 1 each term reduces to the window's `reservePercentPoints`
 * over the same denominator.
 *
 * It is comparative data, not a ranking, an ordering, or a recommendation, and
 * it never supersedes `runway` as the completion-risk gate.
 */
export type EffectiveSelection = Partial<
  Record<typeof SELECTION_SCALAR_KEY, number>
> & {
  status: "known" | "unknown";
  /**
   * Bounding windows that blocked the scalar. Any named window makes the whole
   * scope unmeasurable. Omitted when `status` is `unknown` only because every
   * bound is untriggered (no cycle to weight).
   */
  unmeasurableWindowIds?: string[];
};

/**
 * A contradiction between what a scope's own meter reports and what a bound it
 * only inherits from a broader scope reports: the inherited window reports
 * nothing left while every window metered for this scope alone still reports
 * allowance.
 *
 * Publishing the inherited zero as the scope's effective remaining would assert
 * an exhaustion the readings themselves dispute, so the conflict is published
 * as data instead and the scope's `status` stays `unknown`. It is a disclosure
 * of uncertainty, not a claim that the scope is available.
 */
export type BoundConflict = {
  /** Inherited bounds reporting zero remaining. */
  exhaustedWindowIds: string[];
  /** Windows metered for this scope alone, all still reporting allowance. */
  liveWindowIds: string[];
};

export type QuotaWindow = {
  id: string;
  label: string;
  kind: "session" | "weekly" | "monthly" | "model" | "credits" | "unknown";
  percentUsed?: number;
  percentRemaining?: number;
  /**
   * Parent window this used-share belongs to. Present only when the window is
   * not an independent allowance: `percentUsed` is the share of that parent,
   * and `percentRemaining` is omitted rather than derived.
   */
  shareOf?: string;
  startsAt?: string;
  resetsAt?: string;
  resetText?: string;
  windowSeconds?: number;
  spentUsd?: number;
  limitUsd?: number;
  /** Credit-unit amounts for non-USD credit caps (e.g. workspace spend controls). */
  limitCredits?: number;
  usedCredits?: number;
  remainingCredits?: number;
  creditUnit?: string;
  /** Cycle-average pace relative to generatedAt. Not cached. */
  pace?: QuotaPace;
};

export type EffectiveAvailability = {
  scope: string;
  status: "known" | "unknown";
  effectivePercentRemaining?: number;
  boundedBy: string[];
  limitingWindowIds?: string[];
  /**
   * Present only when this scope's own windows contradict an inherited bound
   * that reads zero. `status` is then `unknown` and no effective percentage,
   * runway, or selection scalar is asserted: the conflict itself is the
   * reported fact.
   */
  boundConflict?: BoundConflict;
  /** Compact pace over every bounding window, not only the current limiter. */
  pace?: EffectivePaceSummary;
  /**
   * Effective usable runway across every authoritative bounding window, derived
   * from this report's single generatedAt clock. Not cached.
   */
  runway?: EffectiveRunway;
  /**
   * Advisory comparative selection data for this scope. Published as data for a
   * consumer to compare scopes and accounts itself; quota-axi never ranks or
   * routes. Not cached.
   */
  selection?: EffectiveSelection;
};

export type QuotaSemantics = {
  status: "known" | "partial" | "unknown";
  /** Fixed per-provider prose. Omitted from default `--json`; see `--full`. */
  description?: string;
  effectiveAvailability: EffectiveAvailability[];
  unresolvedWindowIds?: string[];
};

export type SourceAttempt = {
  source: string;
  status: "success" | "failed" | "skipped";
  error?: string;
  credentialPresent?: boolean;
  /**
   * Whether this credential source was not genuinely absent and failed to
   * yield a reading. Left unset it is derived by `isDegradedSourceAttempt`; set it explicitly
   * only to correct that derivation for an attempt that is not a credential
   * problem.
   */
  degraded?: boolean;
};

/** A non-absent credential source that did not yield the reported reading. */
export type DegradedSource = {
  source: string;
  error?: string;
};

/**
 * The local selector a discovered account lane reads, so a consumer can map
 * the lane back to the configuration that names it. Never a credential or a
 * verified user identity. Published only by `--full`.
 */
export type AccountLocator = {
  /** Which kind of selector `path` is, such as `config-dir`. */
  kind: string;
  path: string;
  /** The exact secure-store service the lane reads, where one applies. */
  keychainService?: string;
  /**
   * True only for the lane the process-selected credential owns, which alone
   * may run delegated refresh; false for a read-only sibling lane.
   */
  delegateEligible?: boolean;
};

export function isAccountKey(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9][a-z0-9:_-]{0,95}$/.test(value);
}

export type ProviderAccount = {
  /** Opaque local lane identity, stable across refresh and discovery order. */
  accountKey: string;
  /** A sibling reported alone must not overwrite the selected account's cache slot. */
  retainAccountKey?: boolean;
  /** Exact local selector evidence, published on the lane's row by `--full`. */
  locator?: AccountLocator;
  /**
   * Resolves undefined when the lane establishes no distinct account. A
   * reading that covers credential keys folded into this lane names them in
   * its `accountKeys`; the collector puts the lane's own key first.
   */
  fetchQuota(options: ProviderOptions): Promise<ProviderQuota | undefined>;
  inspectAuth(options: ProviderOptions): Promise<AuthProviderReport>;
};

export type ProviderQuota = {
  provider: ProviderId;
  /** Present in account-expanded reports; absent for the legacy single lane. */
  accountKey?: string;
  /**
   * Every credential key this row covers, own `accountKey` first. Present on
   * every quota-axi output quota row; optional here so package consumers can
   * construct ProviderQuota without it. A row covering one credential lists
   * just its own key, and a provider without account discovery lists `default`.
   */
  accountKeys?: string[];
  /**
   * The local selector an expanded lane reads. Present only when the adapter
   * names one and the report expanded; omitted from default `--json`, see
   * `--full`.
   */
  accountLocator?: AccountLocator;
  /** Display name. Omitted from default `--json`; see `--full`. */
  label?: string;
  /** Report provenance. Omitted from default `--json`; see `--full`. */
  source?: ProviderSource;
  plan?: string;
  account?: {
    email?: string;
    organization?: string;
    accountId?: string;
    identityStatus?: "verified" | "unverified";
  };
  windows: QuotaWindow[];
  quotaSemantics?: QuotaSemantics;
  credits?: {
    remaining?: number;
    unlimited?: boolean;
    unit?: "usd" | "cny" | "credits";
    /**
     * Every wallet a vendor reports when it reports more than one, one entry
     * per currency with its own unit. `remaining`/`unit` above mirror the
     * funded entry so single-value consumers keep working; this array keeps
     * every currency visible instead of letting a zero wallet mask a funded
     * one. Absent when a single balance makes the scalar complete.
     */
    balances?: {
      remaining: number;
      unit: "usd" | "cny" | "credits";
    }[];
  };
  /**
   * PHI-safe job-outcome sample from a vendor list command. Counts only;
   * never prompts, URLs, ids, or account identity. Restored on cache reuse
   * the same way `credits` is; absent when the snapshot carried none.
   */
  jobs?: {
    sampled: number;
    completed: number;
    failed: number;
    other: number;
  };
  state: {
    status: ProviderStatus;
    stale: boolean;
    refreshedAt?: string;
    error?: string;
    retryAfter?: string;
    /**
     * Local credential usability independent of quota windows.
     * `expired_refreshable` is soft expiry (not sign-out); `usable` may still
     * have unknown consumer quota (for example Pi xAI model auth only).
     */
    authStatus?: ProviderAuthStatus;
    reason?: ProviderStateReason;
    remedyCommand?: string;
    untrustedWindowIds?: string[];
    /**
     * Sources that were superseded: a working source answered for this
     * provider while these were broken or could not be read. Present only on a
     * fresh reading, so the breakage behind a healthy row stays visible.
     */
    degradedSources?: DegradedSource[];
    /** Omitted from default `--json`; see `--full`. */
    sourcesTried?: string[];
    /**
     * Sparse marker: this fresh reading is the last successful one, served
     * from the cache instead of asking the vendor again, and `refreshedAt`
     * (kept in default `--json` when this is set) says when it was taken.
     */
    reused?: true;
  };
  attempts?: SourceAttempt[];
  /**
   * Sparse JSON marker, present only when this lane has positive evidence it
   * is not set up. Default TOON omits those providers; `--json` keeps the lane.
   * Applied at serialization from `providerPresence`, never by an adapter.
   */
  notSetUp?: true;
  /**
   * The device this row was read on. Present on every row only when the user
   * configured `remotes`; a local-only report never carries it.
   */
  device?: string;
  /**
   * A readable account name that travels with a multi-device read: the name
   * the remote's own config gives the lane, else its account's email name.
   * Dropped from output below `--full`.
   */
  accountLabel?: string;
};

/** One device in a multi-device report: the local machine or a configured remote. */
export type DeviceReport = {
  device: string;
  status: "ok" | "offline" | "unsupported";
  /** Why a device gave no reading. Never a credential or raw response. */
  error?: string;
};

export type QuotaAxiResponse = {
  generatedAt: string;
  /** 5, or 6 when accounts expand; 7 for a multi-device report. */
  schemaVersion: 5 | 6 | 7;
  providers: ProviderQuota[];
  /** Present only when `remotes` is configured: one entry per device. */
  devices?: DeviceReport[];
  help?: string[];
};

export type ProviderOptions = {
  allowKeychainPrompt: boolean;
  /**
   * Explicitly permit one bounded Claude Code inference to read quota response
   * headers when an env bearer cannot use the zero-spend usage endpoint.
   */
  allowClaudeInference?: boolean;
  /** Restrict discovery to the provider's selected native profile file. */
  credentialMode?: "profile-only";
  /**
   * Permit the quota path to run a vendor CLI's own non-interactive refresh
   * command when the same stored access token is expired, refreshable, and
   * definitively rejected, then re-read the refreshed token from the vendor's
   * store. `--no-credential-refresh` turns it off. Consulted only by
   * `fetchQuota`; `inspectAuth` always reports the credential state it finds on
   * disk.
   */
  refreshCredentials: boolean;
};

export type ProviderAdapter = {
  id: ProviderId;
  label: string;
  /**
   * Credential sources that can hold a credential without showing the user
   * has this provider, such as Copilot's GitHub CLI fallback. A skip there,
   * or a request through it that was definitively refused, is not evidence
   * of use when the human report folds providers that are not set up; a
   * request through it that failed transiently still is.
   */
  incidentalSources?: readonly string[];
  /**
   * Whether a skipped attempt this adapter recorded left presence unknown
   * rather than showing the source genuinely absent, such as a configuration
   * naming no confirmable account or an installed tool that failed. The
   * adapter that owns the source is the only thing that can read its own
   * skips, so it decides here instead of the human report guessing from
   * error wording. A provider with such a skip is never folded as not set up.
   */
  isUncertainSkip?(attempt: SourceAttempt): boolean;
  discoverAccounts?(
    options?: ProviderOptions,
    operation?: "quota" | "auth",
  ): Promise<ProviderAccount[] | undefined>;
  fetchQuota(options: ProviderOptions): Promise<ProviderQuota>;
  inspectAuth(options: ProviderOptions): Promise<AuthProviderReport>;
};

export type AuthSourceReport = {
  source: string;
  path?: string;
  status: "available" | "missing" | "invalid" | "expired" | "skipped" | "error";
  error?: string;
  credentialPresent?: boolean;
};

export type AuthProviderReport = {
  provider: ProviderId;
  accountKey?: string;
  /**
   * Credential keys the matching quota row would cover. Used only to match
   * Magpie bindings; `inspectAccountAuth` strips it before publishing.
   */
  accountKeys?: string[];
  sources: AuthSourceReport[];
};

/** A coarse editorial classification relative to the current model frontier. */
export type IntelligenceBucket = "high" | "medium" | "low";

/** Native-provider model knowledge used by the `models` evidence join. */
export type ModelCatalogEntry = {
  provider: ProviderId;
  id: string;
  label: string;
  intelligence: IntelligenceBucket;
  /** Known model-scoped quota window IDs, without period suffixes. */
  windowIds?: string[];
  /** Human-facing or provider naming aliases, never launch identifiers. */
  aliases?: string[];
  notes?: string;
};

export type ModelCatalog = {
  /** ISO calendar date for this reviewed catalog snapshot. */
  version: string;
  provenance: string;
  entries: ModelCatalogEntry[];
};

export type ProviderStateSummary = Pick<
  ProviderQuota["state"],
  "status" | "stale" | "authStatus" | "reason" | "remedyCommand"
>;

export type ModelQuotaRecord = {
  accountKey?: string;
  provider: ModelCatalogEntry["provider"];
  id: string;
  label: string;
  intelligence: IntelligenceBucket;
  /** The effective availability scope used as evidence for this row. */
  quotaScopes: string[];
  /** Omitted when quota relationships are unavailable or unknown. */
  effective?: EffectiveAvailability;
  state: ProviderStateSummary;
};

export type ModelReference = Pick<
  ModelQuotaRecord,
  "provider" | "accountKey" | "id"
>;

/** Opt-in ordering keys. Future keys require their own evidence and docs. */
export type ModelSortKey = "runway";

export type ModelSortResult = {
  key: ModelSortKey;
  /** Groups with equal comparator evidence, never hidden behind array order. */
  tieGroups: ModelReference[][];
};

export type ModelsResponse = {
  generatedAt: string;
  schemaVersion: 1 | 2;
  catalog: Pick<ModelCatalog, "version" | "provenance">;
  models: ModelQuotaRecord[];
  /** Provider/model window scopes with no corresponding catalog entry. */
  unmatchedWindowIds?: string[];
  /** Present only when an explicit comparator was requested. */
  sort?: ModelSortResult;
};
