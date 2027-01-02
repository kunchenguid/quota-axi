import { runAxiCli } from "axi-sdk-js";
import {
  authCommand,
  modelsCommand,
  providersCommand,
  quotaCommand,
  type QuotaContext,
} from "./commands.js";
import { PROVIDER_IDS } from "./types.js";
import { VERSION } from "./version.js";

export const DESCRIPTION =
  "Report local agent-provider quota windows and model quota evidence.";

export const TOP_HELP = `usage: quota-axi [quota|auth|models|providers] [flags]
commands[4]:
  (none)=quota, auth, models, providers
output:
  Default TOON reports local quota evidence. Providers that are not set up are omitted and counted in one help line; --full and an explicit --provider list them. --json keeps every provider and sets notSetUp true on the absent ones. models is a deterministic data join; --sort runway is explicit opt-in ordering. --tui renders a live human terminal report instead (r refreshes, q quits); providers that are not set up fold into one line that a or --all expands.
  providers [--json] lists all supported provider IDs in declaration order without reading credentials or quota.
  Repeated --provider flags accumulate in first-seen order: --provider zai --provider codex equals --provider zai,codex.
  --tui palette: --theme light|dark|system, else QUOTA_AXI_THEME, else dark. system follows OS appearance on each refresh; unavailable or unknown settings fall back to dark.
notes:
  Every quota read, including each --tui refresh, may delegate an expired session's renewal to the vendor CLI that owns it. --no-credential-refresh disables delegated credential refresh; auth is always read-only.
  {"tui":{"show":"used"}} in ~/.config/quota-axi/config.json (or $XDG_CONFIG_HOME/quota-axi/config.json) makes --tui draw what each window has used instead of what is left, and {"tui":{"accountLabels":{"~/.claude-work":"work","claude-swap:<digest>":"team"}}} titles the lane with that config directory or account key claude · work or claude · team on its --tui card; neither changes TOON or JSON.
  {"remotes":[{"label":"Desktop","ssh":"desktop"}],"localLabel":"Laptop"} in the same file also reads each listed device's own \`quota-axi --json\` over non-interactive ssh (BatchMode, 5s connect, 25s total, in parallel) and merges its rows into the default report, --json, and --tui, tagging every row and card with its device. Only quota JSON crosses ssh, never a credential. A device that is offline, slow, or refuses shows one device_offline row or card with the reason. The remote ssh shell must be POSIX with env; a recognized cmd.exe or PowerShell rejection shows device_unsupported instead. The local report can wait up to 25s for a remote and never fails because of one. QUOTA_AXI_REMOTES=off reads this device only. Without remotes nothing changes.
  Every read asks the vendor unless --max-age <duration> or QUOTA_AXI_MAX_AGE (the flag wins) opts into reuse: a provider's last successful reading is then served while younger than that bound and the credential selection and local credential files are unchanged, and processes starting together make one vendor read. --full ignores QUOTA_AXI_MAX_AGE, except on a device read by another device's multi-device report, and --tui r always reads the vendor. A reused reading stays fresh and carries reused true plus its original refreshedAt. QUOTA_AXI_SNAPSHOT=<cache-format file> answers every provider from that file instead, for tests and fixtures.
  Claude reports one lane, the profile this process selects, unless QUOTA_AXI_CLAUDE_PROFILES opts in: a path-delimiter-separated list of absolute Claude config directories (each exactly as CLAUDE_CONFIG_DIR would name it). Then the selected profile, the default profile when it holds a credential, and each listed directory become their own accountKey lanes; only the selected lane uses CLAUDE_CODE_OAUTH_TOKEN or delegated refresh, and --full --json names each lane's accountLocator. With a nonempty list, QUOTA_AXI_CLAUDE_PROFILES_ONLY=1 reports only listed stores in list order. If the selected store is omitted, no lane uses its environment token or refresh. QUOTA_AXI_CLAUDE_SWAP=1 instead reports one claude-swap:<digest> lane per account the third-party claude-swap lists in \`cswap list --json\`, taking no credential from it. Failures are unavailable and never fall back to native Claude; auth and --no-credential-refresh do not run cswap.
  QUOTA_AXI_CODEX_HOMES adds listed absolute Codex homes to ordinary Codex account discovery as read-only lanes with their own quota and --full --json accountLocator; unset leaves ordinary Codex discovery unchanged.
  --profile-only requires explicit CLAUDE_CONFIG_DIR or CODEX_HOME plus exactly one matching provider. It reads only that credential file: no Keychain, Pi, CLI RPC, fallback, refresh, or cache. With --full --json, non-secret account identity, source, and attempts remain visible; tokens and file contents remain excluded, and ordinary output remains redacted.
flags[17]:
  --provider <${PROVIDER_IDS.join(",")}>, --json, --full, --tui, --refresh <30s-24h>, --once, --theme <light|dark|system>, --all, --max-age <0-1h>, --allow-keychain-prompt, --allow-claude-inference, --no-credential-refresh, --profile-only, --intelligence <high|medium|low>, --sort <runway>, --help, -v/--version
examples:
  quota-axi
  quota-axi --provider claude
  quota-axi --provider claude --allow-claude-inference
  CLAUDE_CONFIG_DIR=/path/to/profile quota-axi --provider claude --profile-only --full --json
  quota-axi --provider agy
  quota-axi --provider cursor,copilot,grok,kimi,zai
  quota-axi --json
  quota-axi --full
  quota-axi --tui
  quota-axi --tui --refresh 1m
  quota-axi --tui --once
  quota-axi --tui --all
  quota-axi --tui --theme light
  quota-axi --no-credential-refresh
  quota-axi --json --max-age 90s
  quota-axi --tui --no-credential-refresh
  quota-axi providers --json
  quota-axi auth
  quota-axi models --intelligence high
  quota-axi models --sort runway
`;

const commands = {
  quota: quotaCommand,
  auth: authCommand,
  models: modelsCommand,
  providers: providersCommand,
};

type MainOptions = {
  argv?: string[];
  stdout?: { write: (chunk: string) => unknown };
  binPath?: string;
};

export async function main(options: MainOptions = {}): Promise<void> {
  const binPath = options.binPath ?? process.argv[1] ?? "quota-axi";
  const argv = normalizeArgv(options.argv ?? process.argv.slice(2));

  await runAxiCli<QuotaContext>({
    argv,
    description: DESCRIPTION,
    version: VERSION,
    topLevelHelp: TOP_HELP,
    ...(options.stdout ? { stdout: options.stdout } : {}),
    commands,
    // `quota` is the implicit default command, so the bare-invocation home view
    // is never reached (see normalizeArgv); wiring it keeps the SDK contract.
    home: quotaCommand,
    resolveContext: () => ({ binPath }),
    getCommandHelp: (command) =>
      Object.hasOwn(commands, command) ? TOP_HELP : undefined,
  });
}

/**
 * Route the flag-first default surface onto the `quota` command. `quota-axi`,
 * `quota-axi --json`, and `quota-axi --provider claude` all mean "run quota",
 * but runAxiCli routes on argv[0] and rejects a leading flag. Prefixing the
 * implicit `quota` command name preserves the historical surface while letting
 * the SDK own routing, help, version, and error framing.
 */
export function normalizeArgv(raw: string[]): string[] {
  if (raw[0] === "--") raw = raw.slice(1);
  if (raw.length === 0) return ["quota"];
  if (findLegacyFlag(raw, (arg) => arg === "--help" || arg === "-h") >= 0) {
    return ["--help"];
  }
  const versionIndex = findLegacyFlag(raw, isVersionFlag);
  if (versionIndex >= 0) {
    return [raw[versionIndex]];
  }
  const commandIndex = findCommand(raw);
  if (commandIndex > 0) {
    return [
      raw[commandIndex],
      ...raw.slice(0, commandIndex),
      ...raw.slice(commandIndex + 1),
    ];
  }
  const first = raw[0];
  if (raw.length === 1 && isTopLevelFlag(first)) {
    return raw;
  }
  if (Object.hasOwn(commands, first) || first === "update") {
    return raw;
  }
  if (first.startsWith("-")) {
    return ["quota", ...raw];
  }
  return raw;
}

function isTopLevelFlag(flag: string): boolean {
  return flag === "--help" || isVersionFlag(flag);
}

function isVersionFlag(flag: string): boolean {
  return flag === "-v" || flag === "-V" || flag === "--version";
}

function findLegacyFlag(
  raw: string[],
  predicate: (arg: string) => boolean,
): number {
  for (let index = 0; index < raw.length; index++) {
    const arg = raw[index];
    if (arg === "--provider") {
      index++;
      continue;
    }
    if (predicate(arg)) return index;
  }
  return -1;
}

function findCommand(raw: string[]): number {
  for (let index = 0; index < raw.length; index++) {
    const arg = raw[index];
    if (arg === "--provider") {
      index++;
      continue;
    }
    if (Object.hasOwn(commands, arg) || arg === "update") {
      return index;
    }
  }
  return -1;
}
