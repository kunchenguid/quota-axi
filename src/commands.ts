import { AxiError } from "axi-sdk-js";
import { annotateQuotaAdvice } from "./advice.js";
import {
  parseFlags,
  parseModelsFlags,
  readMaxAgeEnv,
  parseThemeValue,
  type QuotaFlags,
} from "./args.js";
import {
  fetchLockPathFor,
  isSnapshotFile,
  readReusableProviders,
  readSnapshotProviders,
  stampReadingInputs,
  writeCachedProviders,
} from "./cache.js";
import { delimiter } from "node:path";
import {
  CLAUDE_PROFILES_ENV,
  claudeListedProfiles,
} from "./lib/claude-profile.js";
import { CODEX_HOMES_ENV, codexListedHomes } from "./lib/codex-home.js";
import { takeFetchTurn } from "./lib/fetch-lock.js";
import { withInputTrace } from "./lib/input-trace.js";
import { withQuotaSemantics } from "./interpretation.js";
import { createModelsResponse, MODEL_CATALOG_PROVIDER_IDS } from "./models.js";
import { providerPresence } from "./lib/source-attempts.js";
import {
  ACCOUNT_LABELS_ENV,
  isRemoteNotSetUp,
  mergeDeviceReadings,
  readRemoteDevices,
  remotesEnabled,
  type RemoteReadRequest,
} from "./lib/remote-devices.js";
import {
  readRemoteConfig,
  readTuiAccountLabels,
  readTuiShowPreference,
  type RemoteConfig,
} from "./lib/user-config.js";
import { resolveSystemTuiTheme } from "./lib/system-theme.js";
import { nowIso } from "./lib/time.js";
import {
  coalesceVerifiedSubscriptions,
  fetchAccountQuotas,
  inspectAccountAuth,
} from "./providers/accounts.js";
import { failedProvider } from "./providers/common.js";
import { claudeSwapEnabled } from "./providers/claude-swap.js";
import {
  magpieAuth,
  magpieConfigFor,
  magpieReadings,
  magpieReplacesNativeAccount,
} from "./providers/magpie.js";
import { PROVIDERS } from "./providers/index.js";
import {
  quotaJsonReport,
  redactedResponse,
  renderAuthToon,
  renderModelsToon,
  renderQuotaToon,
} from "./render.js";
import { formatInterval, runLiveTui, type LiveTuiIo } from "./tui-live.js";
import type { ProviderPresence } from "./lib/source-attempts.js";
import {
  detectTuiColorDepth,
  renderQuotaTui,
  renderTuiHintLine,
  type TuiColorDepth,
  type TuiTheme,
} from "./tui.js";
import { scrollHint } from "./tui-viewport.js";
import {
  PROVIDER_IDS,
  type AuthProviderReport,
  type ProviderId,
  type ProviderOptions,
  type ProviderQuota,
  type QuotaAxiResponse,
} from "./types.js";

export type QuotaContext = {
  binPath: string;
};

const DEFAULT_REFRESH_SECONDS = 300;

export function providersCommand(args: string[]) {
  const unsupported = args.find((arg) => arg !== "--json");
  if (unsupported !== undefined) {
    throw new AxiError(`unknown argument: ${unsupported}`, "VALIDATION_ERROR", [
      "Run `quota-axi providers --json` to list all supported provider IDs",
    ]);
  }
  const report = { providers: PROVIDER_IDS };
  return args.includes("--json") ? JSON.stringify(report, null, 2) : report;
}

export async function quotaCommand(
  args: string[],
  context: QuotaContext | undefined,
): Promise<string> {
  const binPath = context?.binPath ?? "quota-axi";
  const flags = parseFlags(args);
  validateProfileOnly(flags);
  validateClaudeInference(flags);
  validateCodexHomes(flags.providers, flags.profileOnly);
  const options: ProviderOptions = {
    allowKeychainPrompt: flags.profileOnly ? false : flags.allowKeychainPrompt,
    refreshCredentials: flags.profileOnly ? false : !flags.noCredentialRefresh,
    ...(flags.allowClaudeInference ? { allowClaudeInference: true } : {}),
    ...(flags.profileOnly ? { credentialMode: "profile-only" as const } : {}),
  };

  const maxAgeSeconds = flags.profileOnly ? 0 : readMaxAge(flags);
  const devices = devicePlan(flags, options);

  if (flags.tui) return quotaTuiReport(flags, options, maxAgeSeconds, devices);

  const response = await loadQuota(
    flags.providers,
    options,
    false,
    maxAgeSeconds,
    devices && withMaxAge(devices, flags, maxAgeSeconds),
  );
  // Presence reads source attempts, which redaction removes, so both the JSON
  // marker and the TOON omission are classified on the complete model first.
  // The same rule as the human report: an explicit --provider never folds,
  // and --full adds the omitted rows back instead of counting them.
  const laneAbsent = response.providers.map(
    (provider) => lanePresence(provider, devices) === "absent",
  );
  if (flags.json) {
    return JSON.stringify(
      quotaJsonReport(withRemoteReadLabels(response), flags.full, laneAbsent),
      null,
      2,
    );
  }
  // Rows fold per device, so a provider set up on one machine keeps its rows
  // there. Only a provider set up on no device is counted as omitted.
  const folds = !flags.full && !flags.explicitProviders;
  const absentOnDevice = absentGroups(
    response.providers,
    laneAbsent,
    deviceProviderKey,
  );
  const shown = folds
    ? {
        ...response,
        providers: response.providers.filter(
          (provider) => !absentOnDevice.has(deviceProviderKey(provider)),
        ),
      }
    : response;
  return renderQuotaToon(
    redactedResponse(shown, flags.full),
    binPath,
    flags.full,
    folds
      ? [
          ...absentGroups(
            response.providers,
            laneAbsent,
            (provider) => provider.provider,
          ),
        ]
      : [],
  );
}

/**
 * When another device is reading this one, each lane carries the name this
 * device's own config gives it, so its card reads the same over there. Only a
 * remote read sets the variable; ordinary `--json` output is unchanged.
 */
function withRemoteReadLabels(response: QuotaAxiResponse): QuotaAxiResponse {
  if (!isRemoteRead()) return response;
  const label = readTuiAccountLabels();
  return {
    ...response,
    providers: response.providers.map((provider) => {
      const accountLabel = label(provider);
      return accountLabel ? { ...provider, accountLabel } : provider;
    }),
  };
}

/** Whether another device's multi-device report started this process. */
function isRemoteRead(): boolean {
  return process.env[ACCOUNT_LABELS_ENV] === "1";
}

/** The configured devices and what each remote is asked for. */
type DevicePlan = { config: RemoteConfig; request: RemoteReadRequest };

/**
 * The multi-device read, or undefined for a local-only report: nothing
 * configured, the switch is off, or the read is a fixture or one explicit
 * credential file, which are local by definition.
 */
function devicePlan(
  flags: QuotaFlags,
  options: ProviderOptions,
): DevicePlan | undefined {
  if (options.credentialMode === "profile-only" || snapshotFile()) {
    return undefined;
  }
  const config = readRemoteConfig();
  if (!remotesEnabled(config)) return undefined;
  return {
    config,
    request: {
      ...(flags.explicitProviders ? { providers: flags.providers } : {}),
      noCredentialRefresh: flags.noCredentialRefresh,
    },
  };
}

/**
 * Carries the freshness bound to the remotes: an explicit `--max-age` or a
 * local bound above zero is forwarded; otherwise each remote keeps its own
 * default, including its own `QUOTA_AXI_MAX_AGE`.
 */
function withMaxAge(
  plan: DevicePlan,
  flags: QuotaFlags,
  maxAgeSeconds: number,
): DevicePlan {
  const forwarded =
    flags.maxAgeSeconds !== undefined
      ? flags.maxAgeSeconds
      : maxAgeSeconds > 0
        ? maxAgeSeconds
        : undefined;
  return forwarded === undefined
    ? plan
    : { ...plan, request: { ...plan.request, maxAgeSeconds: forwarded } };
}

/**
 * A lane's presence. This device's lanes read their source attempts; another
 * device's lanes arrive without attempts, so its own `notSetUp` marker, set
 * from the same classification there, decides.
 */
function lanePresence(
  provider: ProviderQuota,
  devices: DevicePlan | undefined,
): ProviderPresence {
  if (devices && provider.device !== devices.config.localLabel) {
    if (provider.state.status === "fresh") return "live";
    if (provider.state.status === "stale") return "stale";
    return provider.notSetUp === true ? "absent" : "attention";
  }
  return providerPresence(provider, PROVIDERS[provider.provider]);
}

/**
 * Groups, named by `keyOf`, whose every lane is absent, in first-seen order.
 * One live or uncertain lane keeps its group's rows; schema 6 folds a provider
 * only when all of its lanes are absent.
 */
function absentGroups<Key>(
  providers: ProviderQuota[],
  laneAbsent: readonly boolean[],
  keyOf: (provider: ProviderQuota) => Key,
): Set<Key> {
  const everyLaneAbsent = new Map<Key, boolean>();
  providers.forEach((provider, index) => {
    const key = keyOf(provider);
    everyLaneAbsent.set(
      key,
      (everyLaneAbsent.get(key) ?? true) && laneAbsent[index] === true,
    );
  });
  return new Set(
    [...everyLaneAbsent].filter(([, absent]) => absent).map(([key]) => key),
  );
}

function deviceProviderKey(provider: ProviderQuota): string {
  return JSON.stringify([provider.device, provider.provider]);
}

/**
 * Render the human report. On an interactive terminal it stays live until the
 * operator quits and then echoes the final frame onto the normal screen;
 * everywhere else (pipes, CI, `--once`) it renders a single frame.
 */
async function quotaTuiReport(
  flags: QuotaFlags,
  options: ProviderOptions,
  maxAgeSeconds: number,
  devices: DevicePlan | undefined,
): Promise<string> {
  // Human display preferences, so they are read only on this path: TOON and
  // JSON never see them.
  const show = readTuiShowPreference();
  const accountLabel = readTuiAccountLabels();
  // Precedence: --theme, then QUOTA_AXI_THEME, then dark.
  // A blank variable selects nothing, matching the project's env conventions.
  // Validated once here so a variable edited mid-session can never throw inside
  // the live loop.
  const envTheme = process.env.QUOTA_AXI_THEME?.trim();
  const themeSetting =
    flags.theme ??
    (envTheme === undefined || envTheme === ""
      ? "dark"
      : parseThemeValue(envTheme, "QUOTA_AXI_THEME"));
  let theme: TuiTheme = "dark";
  const resolveTheme = async (): Promise<void> => {
    theme =
      themeSetting === "system" ? await resolveSystemTuiTheme() : themeSetting;
  };
  const terminal = (): {
    columns?: number;
    colorDepth: TuiColorDepth;
    theme: TuiTheme;
  } => ({
    ...(process.stdout.columns === undefined
      ? {}
      : { columns: process.stdout.columns }),
    colorDepth: detectTuiColorDepth(process.env, process.stdout.isTTY === true),
    theme,
  });
  // A provider named with --provider is always drawn in full; otherwise the
  // providers that are not set up fold into one line until `a` or --all.
  let showNotSetUp = flags.all || flags.explicitProviders;
  let notSetUp = 0;
  const frame = (full: QuotaAxiResponse): string => {
    // Another device's not-set-up providers fold away with the rest of them:
    // they are drawn only while not-set-up cards are expanded, and they are
    // counted so `a` is offered even when only a remote has any.
    const folded = (provider: ProviderQuota): boolean =>
      devices !== undefined &&
      !showNotSetUp &&
      isRemoteNotSetUp(provider, devices.config.localLabel);
    const response = {
      ...full,
      providers: full.providers.filter((provider) => !folded(provider)),
    };
    const hiddenRemote = full.providers.length - response.providers.length;
    // Presence reads the source attempts, which redaction removes, so it is
    // derived from the complete model before the renderer sees the report.
    const presence = response.providers.map((provider) =>
      lanePresence(provider, devices),
    );
    notSetUp =
      presence.filter((entry) => entry === "absent").length + hiddenRemote;
    // Redaction also removes the locator a lane label can be keyed by. This
    // device's labels name its own config directories, so a lane read on
    // another device keeps the name that came with it.
    const accountLabels = response.providers.map((provider) =>
      devices && provider.device !== devices.config.localLabel
        ? provider.accountLabel
        : accountLabel(provider),
    );
    return renderQuotaTui(redactedResponse(response, flags.full), {
      ...terminal(),
      full: flags.full,
      presence,
      showNotSetUp,
      show,
      accountLabels,
    });
  };

  if (flags.once || !isInteractiveTerminal()) {
    await resolveTheme();
    return frame(
      await loadQuota(
        flags.providers,
        options,
        false,
        maxAgeSeconds,
        devices && withMaxAge(devices, flags, maxAgeSeconds),
      ),
    );
  }

  const refreshSeconds = flags.refreshSeconds ?? DEFAULT_REFRESH_SECONDS;
  const refreshing = `refreshing every ${formatInterval(refreshSeconds)}`;
  const keyHints = (): string[] =>
    flags.explicitProviders || notSetUp === 0
      ? []
      : [`a ${showNotSetUp ? "hide" : "show"} not set up`];
  // A scheduled frame never reuses the loop's own previous frame, which is a
  // full interval old, unless --max-age explicitly allows it; a newer reading
  // from another process still answers.
  const tickMaxAgeSeconds =
    flags.maxAgeSeconds === undefined
      ? Math.min(maxAgeSeconds, refreshSeconds - 1)
      : maxAgeSeconds;
  const last = await runLiveTui<QuotaAxiResponse>({
    // `r` is an operator asking for a new reading now, so it never reuses
    load: async (trigger) => {
      await resolveTheme();
      const age =
        trigger === "refresh"
          ? 0
          : trigger === "tick"
            ? tickMaxAgeSeconds
            : maxAgeSeconds;
      return loadQuota(
        flags.providers,
        options,
        true,
        age,
        // `r` asks every device for a new reading now.
        devices &&
          (trigger === "refresh"
            ? { ...devices, request: { ...devices.request, maxAgeSeconds: 0 } }
            : withMaxAge(devices, flags, age)),
      );
    },
    render: frame,
    status: (scroll) =>
      renderTuiHintLine(
        scrollHint(
          scroll,
          ["Press r to refresh", "q to quit", ...keyHints(), refreshing].join(
            " · ",
          ),
          keyHints(),
        ),
        terminal(),
      ),
    keys: flags.explicitProviders
      ? {}
      : {
          // Only while something is folded or expanded, so the state never
          // flips silently behind a hint that is not shown.
          a: () => {
            if (notSetUp > 0) showNotSetUp = !showNotSetUp;
          },
        },
    intervalMillis: refreshSeconds * 1000,
    io: processLiveTuiIo(),
  });
  return last === undefined ? "" : frame(last);
}

function isInteractiveTerminal(): boolean {
  return process.stdout.isTTY === true && process.stdin.isTTY === true;
}

function processLiveTuiIo(): LiveTuiIo {
  return {
    stdout: process.stdout,
    stdin: process.stdin,
    rows: () => process.stdout.rows,
    columns: () => process.stdout.columns,
    setTimer: (callback, milliseconds) => setTimeout(callback, milliseconds),
    clearTimer: (handle) => {
      clearTimeout(handle as ReturnType<typeof setTimeout>);
    },
    onResize: (listener) => {
      process.stdout.on("resize", listener);
      return () => {
        process.stdout.off("resize", listener);
      };
    },
    onSignal: (listener) => {
      const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
      for (const signal of signals) process.on(signal, listener);
      return () => {
        for (const signal of signals) process.off(signal, listener);
      };
    },
  };
}

/**
 * Fetch, apply the all-failed exit code, and refresh the cache unless the read
 * is profile-only, which never touches cached quota, or comes from a supplied
 * snapshot. A live report re-evaluates the exit code every cycle so quitting
 * reflects the last frame.
 */
async function loadQuota(
  providers: ProviderId[],
  options: ProviderOptions,
  live: boolean,
  maxAgeSeconds: number,
  devices?: DevicePlan,
): Promise<QuotaAxiResponse> {
  // This device and every remote are read at the same time. The exit code
  // reflects this device alone: a remote that is offline is named in the
  // report, and never makes a good local reading a failure.
  const [response, remotes] = await Promise.all([
    fetchQuota(providers, options, maxAgeSeconds),
    devices
      ? readRemoteDevices(devices.config, devices.request)
      : Promise.resolve(undefined),
  ]);
  const allFailed = response.providers.every(isFailed);
  if (allFailed) process.exitCode = 1;
  else if (live) process.exitCode = undefined;
  return devices && remotes
    ? mergeDeviceReadings(response, devices.config.localLabel, remotes)
    : response;
}

export async function modelsCommand(
  args: string[],
  context: QuotaContext | undefined,
): Promise<string> {
  const binPath = context?.binPath ?? "quota-axi";
  const flags = parseModelsFlags(args);
  const options: ProviderOptions = {
    allowKeychainPrompt: flags.allowKeychainPrompt,
    refreshCredentials: !flags.noCredentialRefresh,
  };
  const quota = await fetchQuota(flags.providers, options, readMaxAge(flags));
  const response = createModelsResponse(quota, {
    ...(flags.intelligence ? { intelligence: flags.intelligence } : {}),
    ...(flags.sort ? { sort: flags.sort } : {}),
  });

  const modelProviders = quota.providers.filter((provider) =>
    MODEL_CATALOG_PROVIDER_IDS.includes(provider.provider),
  );
  if (modelProviders.every(isFailed)) process.exitCode = 1;
  return flags.json
    ? JSON.stringify(response, null, 2)
    : renderModelsToon(response, binPath, flags.full);
}

export async function authCommand(
  args: string[],
  context: QuotaContext | undefined,
): Promise<string> {
  const binPath = context?.binPath ?? "quota-axi";
  const flags = parseFlags(args);
  if (flags.allowClaudeInference) {
    throw new AxiError(
      "--allow-claude-inference is only supported by the quota command",
      "VALIDATION_ERROR",
      ["Run `quota-axi --provider claude --allow-claude-inference`"],
    );
  }
  if (flags.profileOnly) {
    throw new AxiError(
      "--profile-only is only supported by the quota command",
      "VALIDATION_ERROR",
      [
        "Set CLAUDE_CONFIG_DIR and run `quota-axi --provider claude --profile-only --full --json`",
      ],
    );
  }
  if (flags.tui) {
    throw new AxiError(
      "--tui is only supported by the quota command",
      "VALIDATION_ERROR",
      ["Run `quota-axi --tui` for the human quota report"],
    );
  }
  if (flags.maxAgeSeconds !== undefined) {
    throw new AxiError(
      "--max-age is only supported by the quota and models commands",
      "VALIDATION_ERROR",
      ["auth always checks the configured credential sources"],
    );
  }
  // Auth checks current credential sources without delegating a refresh.
  const options: ProviderOptions = {
    allowKeychainPrompt: flags.allowKeychainPrompt,
    refreshCredentials: false,
  };

  const reports = await inspectAuth(flags.providers, options);
  return flags.json
    ? JSON.stringify(
        {
          generatedAt: nowIso(),
          schemaVersion: reports.some((report) => report.accountKey) ? 2 : 1,
          auth: reports,
        },
        null,
        2,
      )
    : renderAuthToon(reports, binPath);
}

function validateClaudeInference(flags: QuotaFlags): void {
  if (!flags.allowClaudeInference) return;
  if (!flags.providers.includes("claude")) {
    throw new AxiError(
      "--allow-claude-inference requires the claude provider",
      "VALIDATION_ERROR",
      ["Run `quota-axi --provider claude --allow-claude-inference`"],
    );
  }
  if (flags.profileOnly) {
    throw new AxiError(
      "--allow-claude-inference cannot be combined with --profile-only",
      "VALIDATION_ERROR",
      ["Remove --profile-only to use the selected env credential"],
    );
  }
  if (flags.tui && !flags.once) {
    throw new AxiError(
      "--allow-claude-inference requires --once with --tui",
      "VALIDATION_ERROR",
      ["Recurring TUI refreshes would repeatedly spend inference quota"],
    );
  }
}

/**
 * Read every provider and refresh the cache, unless the read is profile-only,
 * which never touches cached quota, or comes from a supplied snapshot. A
 * snapshot answers for every provider; otherwise a provider whose last
 * successful reading is younger than `maxAgeSeconds` and was taken under this
 * process's credential selection is served from the cache, and every other
 * provider asks its vendor.
 */
export async function fetchQuota(
  providers: ProviderId[],
  options: ProviderOptions,
  maxAgeSeconds = 0,
): Promise<QuotaAxiResponse> {
  const snapshot = snapshotFile();
  // A mistyped fixture path would otherwise read as a fixture naming no provider
  if (snapshot && !isSnapshotFile(snapshot)) {
    throw new AxiError(
      `${SNAPSHOT_ENV} is not a readable quota snapshot: ${snapshot}`,
      "VALIDATION_ERROR",
      [`Point ${SNAPSHOT_ENV} at a quota-axi cache file, or unset it`],
    );
  }
  const writesCache = options.credentialMode !== "profile-only" && !snapshot;
  const config = writesCache ? magpieConfigFor(providers) : undefined;
  const bindings = config?.accounts ?? [];
  validateCodexHomes(providers, options.credentialMode === "profile-only");
  if (!snapshot && !claudeSwapEnabled())
    validateClaudeProfiles(providers, options);
  // Providers a lock holder already cached, so the report-wide write below
  // does not stamp them a second time
  const cached = new Set<ProviderId>();
  const [gateway, native] = await Promise.all([
    config && bindings.length ? magpieReadings(config) : undefined,
    Promise.all(
      providers.map((provider) => {
        if (snapshot) return snapshotReadings(provider, snapshot);
        return readProvider(
          provider,
          options,
          writesCache ? maxAgeSeconds : 0,
          () => cached.add(provider),
        );
      }),
    ),
  ]);
  // Stamp after every fetch returns: a vendor that computes a reset at
  // response time implies a cycle start no earlier than that instant, so a
  // stamp taken before the request would read an unopened window as
  // `future_cycle_start` by the request latency.
  const generatedAt = nowIso();
  const nativeResults = native.map((readings) =>
    readings.map((reading) => withQuotaSemantics(reading, generatedAt)),
  );
  const results = providers.flatMap((provider, index) => [
    ...(gateway
      ? bindings
          .filter((a) => a.provider === provider)
          .map((a) =>
            withQuotaSemantics(
              gateway(a, Date.parse(generatedAt)),
              generatedAt,
            ),
          )
      : []),
    ...nativeResults[index].filter(
      (report) => !magpieReplacesNativeAccount(config, report),
    ),
  ]);
  if (writesCache) {
    writeCachedProvidersBestEffort(
      nativeResults.flat().filter((report) => !cached.has(report.provider)),
      generatedAt,
    );
  }
  return annotateQuotaAdvice({
    generatedAt,
    providers: results,
  });
}

/**
 * One provider's readings when fresh reuse may answer. Processes that miss
 * the cache together take turns: the lock holder reads the vendor and caches
 * that provider's readings before releasing, so the others are answered by
 * the cache instead of each asking the vendor. `markCached` records that
 * this provider's readings are already in the cache.
 */
async function readProvider(
  provider: ProviderId,
  options: ProviderOptions,
  maxAgeSeconds: number,
  markCached: () => void,
): Promise<ProviderQuota[]> {
  if (!(maxAgeSeconds > 0)) return tracedReadings(provider, options);
  const reused = reusableReadings(provider, maxAgeSeconds);
  if (reused) return reused;
  const turn = await takeFetchTurn(fetchLockPathFor(provider), () =>
    reusableReadings(provider, maxAgeSeconds),
  );
  if (turn.kind === "answered") return turn.value;
  if (turn.kind === "unlocked") return tracedReadings(provider, options);
  try {
    const readings = await tracedReadings(provider, options);
    const readingAt = nowIso();
    writeCachedProvidersBestEffort(
      readings.map((reading) => withQuotaSemantics(reading, readingAt)),
      readingAt,
    );
    markCached();
    return readings;
  } finally {
    turn.lock.release();
  }
}

/**
 * How old a reused reading may be: `--max-age`, else the host's
 * `QUOTA_AXI_MAX_AGE`, else `0`, so reuse is opt-in. `--full` is the audit
 * tier, and account identity and source attempts are never cached, so the
 * host variable does not reach it; only an explicit `--max-age` does. A read
 * started by another device always uses `--full` to name its cards, so there
 * the host variable still applies and this host keeps its vendor-call limit.
 */
function readMaxAge(flags: QuotaFlags): number {
  if (flags.maxAgeSeconds !== undefined) return flags.maxAgeSeconds;
  return flags.full && !isRemoteRead() ? 0 : (readMaxAgeEnv() ?? 0);
}

/** Env var naming a quota snapshot file that answers instead of any vendor. */
export const SNAPSHOT_ENV = "QUOTA_AXI_SNAPSHOT";

function snapshotFile(): string | undefined {
  return process.env[SNAPSHOT_ENV]?.trim() || undefined;
}

/** Read the vendor, recording which local files the reading depended on. */
async function tracedReadings(
  provider: ProviderId,
  options: ProviderOptions,
): Promise<ProviderQuota[]> {
  const { value, inputs } = await withInputTrace(() =>
    fetchAccountQuotas(PROVIDERS[provider], options),
  );
  for (const reading of value) stampReadingInputs(reading, inputs);
  return value;
}

function reusableReadings(
  provider: ProviderId,
  maxAgeSeconds: number,
): ProviderQuota[] | undefined {
  try {
    return readReusableProviders(provider, maxAgeSeconds);
  } catch {
    return undefined;
  }
}

/**
 * A provider's readings from the supplied snapshot. It never falls through to
 * the vendor: a provider the file does not name, or one whose windows have
 * reached their reset, is reported unavailable so a fixture cannot silently
 * read live credentials.
 */
function snapshotReadings(provider: ProviderId, file: string): ProviderQuota[] {
  let readings: ProviderQuota[] | "expired" | undefined;
  try {
    readings = readSnapshotProviders(file, provider);
  } catch {
    readings = undefined;
  }
  if (Array.isArray(readings)) {
    // A snapshot holds every lane's slot, so it publishes one report per
    // verified subscription the same way a live read does
    return coalesceVerifiedSubscriptions(
      readings.map((reading) => ({
        ...reading,
        state: { ...reading.state, sourcesTried: ["snapshot"] },
      })),
    );
  }
  return [
    failedProvider({
      provider,
      label: PROVIDERS[provider].label,
      status: "unavailable",
      error: readings === "expired" ? "snapshot_expired" : "not_in_snapshot",
      sourcesTried: ["snapshot"],
    }),
  ];
}

async function inspectAuth(
  providers: ProviderId[],
  options: ProviderOptions,
): Promise<AuthProviderReport[]> {
  const config = snapshotFile() ? undefined : magpieConfigFor(providers);
  validateClaudeProfiles(providers, options);
  validateCodexHomes(providers, options.credentialMode === "profile-only");
  const [gateway, native] = await Promise.all([
    config?.accounts.length ? magpieAuth(config) : [],
    Promise.all(
      providers.map((provider) =>
        inspectAccountAuth(PROVIDERS[provider], options, (lane) =>
          magpieReplacesNativeAccount(config, lane),
        ),
      ),
    ),
  ]);
  const reports = providers.flatMap((provider, index) => [
    ...gateway.filter((report) => report.provider === provider),
    ...native[index],
  ]);
  return reports.some((report) => report.accountKey)
    ? reports.map((report) => ({
        ...report,
        accountKey: report.accountKey ?? "default",
      }))
    : reports;
}

/**
 * A relative `QUOTA_AXI_CLAUDE_PROFILES` entry fails the read, like a
 * malformed `QUOTA_AXI_MAX_AGE`, instead of being skipped: Claude Code hashes
 * the raw path to name its Keychain item, so quota-axi cannot guess which
 * directory was meant. `--profile-only` ignores the variable entirely.
 */
function validateCodexHomes(
  providers: ProviderId[],
  profileOnly: boolean,
): void {
  if (!providers.includes("codex") || profileOnly) return;
  const [invalid] = codexListedHomes()?.invalid ?? [];
  if (invalid === undefined) return;
  throw new AxiError(
    `${CODEX_HOMES_ENV} entry ${JSON.stringify(invalid)} is not an absolute path`,
    "VALIDATION_ERROR",
    [`List each Codex home as an absolute path, separated by "${delimiter}"`],
  );
}

function validateClaudeProfiles(
  providers: ProviderId[],
  options: ProviderOptions,
): void {
  if (
    !providers.includes("claude") ||
    options.credentialMode === "profile-only"
  )
    return;
  const [invalid] = claudeListedProfiles()?.invalid ?? [];
  if (invalid === undefined) return;
  throw new AxiError(
    `${CLAUDE_PROFILES_ENV} entry ${JSON.stringify(invalid)} is not an absolute path`,
    "VALIDATION_ERROR",
    [
      `List each Claude config directory as an absolute path, exactly as CLAUDE_CONFIG_DIR would name it, separated by "${delimiter}"`,
    ],
  );
}

function isFailed(provider: ProviderQuota): boolean {
  return !["fresh", "stale"].includes(provider.state.status);
}

function validateProfileOnly(flags: QuotaFlags): void {
  if (!flags.profileOnly) return;
  if (flags.providers.length !== 1) {
    throw new AxiError(
      "--profile-only requires exactly one --provider selector",
      "VALIDATION_ERROR",
      ["Choose `--provider claude` or `--provider codex`"],
    );
  }
  const provider = flags.providers[0];
  if (provider !== "claude" && provider !== "codex") {
    throw new AxiError(
      `--profile-only does not support provider: ${provider}`,
      "VALIDATION_ERROR",
      ["Choose `--provider claude` or `--provider codex`"],
    );
  }
  if (snapshotFile()) {
    throw new AxiError(
      `--profile-only cannot be combined with ${SNAPSHOT_ENV}`,
      "VALIDATION_ERROR",
      [`Unset ${SNAPSHOT_ENV} to read the selected profile`],
    );
  }
  if (flags.allowKeychainPrompt) {
    throw new AxiError(
      "--profile-only cannot be combined with --allow-keychain-prompt",
      "VALIDATION_ERROR",
      ["Profile-only mode never reads Keychain credentials"],
    );
  }
  const selector = provider === "claude" ? "CLAUDE_CONFIG_DIR" : "CODEX_HOME";
  if (!process.env[selector]?.trim()) {
    throw new AxiError(
      `--profile-only with --provider ${provider} requires explicit ${selector}`,
      "VALIDATION_ERROR",
      [`Set ${selector} to the profile directory to read`],
    );
  }
}

function writeCachedProvidersBestEffort(
  providers: ProviderQuota[],
  readingAt: string,
): void {
  try {
    writeCachedProviders(providers, readingAt);
  } catch {
    return;
  }
}
