import {
  chmodSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { open } from "node:fs/promises";
import { traceInput } from "./input-trace.js";
import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  claudeEnvOauthToken,
  claudeProfileLocations,
} from "./claude-profile.js";

export type JsonFileReadResult =
  | { status: "success"; value: unknown }
  | { status: "missing" }
  | { status: "invalid"; error: string };

export function collapseHome(path: string): string {
  const home = homedir();
  if (path === home) return "~";
  if (!isAbsolute(path) && !startsWithHomePrefix(path, home)) return path;
  const relativePath = relative(home, path);
  if (relativePath === "") return "~";
  if (isHomeRelativePath(relativePath))
    return `~/${normalizeRelativePath(relativePath)}`;
  if (startsWithHomePrefix(path, home))
    return `~/${path.slice(home.length + 1).replace(/\\/g, "/")}`;
  return path;
}

function isHomeRelativePath(path: string): boolean {
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function normalizeRelativePath(path: string): string {
  return sep === "\\" ? path.replace(/\\/g, "/") : path;
}

function startsWithHomePrefix(path: string, home: string): boolean {
  const separator = path[home.length];
  return (
    separator !== undefined &&
    (separator === "/" || separator === "\\") &&
    samePath(path.slice(0, home.length), home)
  );
}

function samePath(left: string, right: string): boolean {
  if (process.platform === "win32")
    return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

export function cacheFilePath(): string {
  return join(cacheDirPath(), "quotas.json");
}

/**
 * An opaque, deterministic cache-provenance identifier for the Claude profile
 * selected by the current process, or for `profile` when one is given. The
 * selected path never leaves this helper.
 */
export function claudeCredentialContextId(
  profile: ReturnType<typeof claudeProfileLocations> = claudeProfileLocations(),
): string {
  return claudeProfileContextId(profile, claudeEnvOauthToken() !== undefined);
}

/**
 * The identity a profile's own stored credential (file or Keychain item) is
 * cached under, whether or not `CLAUDE_CODE_OAUTH_TOKEN` happens to be set on
 * this invocation. A lane that never consults that token, and a stored
 * credential's own rejection, belong to this identity rather than the
 * env-marked one {@link claudeCredentialContextId} returns.
 */
export function claudeStoredProfileContextId(
  profile: ReturnType<typeof claudeProfileLocations> = claudeProfileLocations(),
): string {
  return claudeProfileContextId(profile, false);
}

function claudeProfileContextId(
  profile: ReturnType<typeof claudeProfileLocations>,
  envSelected: boolean,
): string {
  const { configDir, keychainService } = profile;
  // Include the exact service: it already encodes the secure-storage selector,
  // including a relative raw path hash.
  // Version the identity to withhold snapshots an earlier release wrote for
  // this same selection: `v2` covers former opaque discovery, `v3` the windows
  // 0.1.50 stored with `utilization`/`percent` read as remaining.
  //
  // An explicit environment token selects an account the profile path and
  // Keychain service do not describe, so it earns its own identity: a snapshot
  // taken with one must never be served as stale once it is gone. The marker is
  // appended only when such a token is supplied, so every existing profile
  // keeps the identity it already cached under. It is a presence marker, never
  // any part of the token.
  return createHash("sha256")
    .update(
      JSON.stringify([
        "claude-profile-v3",
        resolve(configDir),
        keychainService,
        ...(envSelected ? ["env-token"] : []),
      ]),
    )
    .digest("hex");
}

// The grant is per Keychain item, so the marker is keyed by the service the
// value read will name, which already encodes any explicit profile directory.
export function claudeKeychainAccessMarkerPath(
  account: string,
  service: string,
): string {
  const serviceSuffix = createHash("sha256")
    .update(service)
    .digest("hex")
    .slice(0, 8);
  const accountSuffix = createHash("sha256")
    .update(account)
    .digest("hex")
    .slice(0, 16);
  return join(
    cacheDirPath(),
    `claude-keychain-access-granted-${serviceSuffix}-account-${accountSuffix}`,
  );
}

export function cursorCliKeychainAccessMarkerPath(account: string): string {
  const accountSuffix = createHash("sha256")
    .update(account)
    .digest("hex")
    .slice(0, 16);
  return join(
    cacheDirPath(),
    `cursor-cli-keychain-access-granted-account-${accountSuffix}`,
  );
}

/** Non-secret proof scoped to the exact Copilot config path, service, and account. */
export function copilotCliKeychainAccessMarkerPath(
  path: string,
  service: string,
  account: string,
): string {
  const suffix = createHash("sha256")
    .update(JSON.stringify([resolve(path), service, account]))
    .digest("hex");
  return join(cacheDirPath(), `copilot-cli-keychain-access-granted-${suffix}`);
}

/** Non-secret proof scoped to the exact Muse Keychain service and account. */
export function museKeychainAccessMarkerPath(
  service: string,
  account: string,
): string {
  const suffix = createHash("sha256")
    .update(JSON.stringify([service, account]))
    .digest("hex");
  return join(cacheDirPath(), `muse-keychain-access-granted-${suffix}`);
}

/** The non-secret modification timestamp in `security` attribute output. */
export function keychainItemModificationDate(
  attributes: string,
): string | undefined {
  const hex = /^\s*"mdat"<timedate>=0x((?:[0-9a-fA-F]{2})+)(?:\s|$)/m.exec(
    attributes,
  )?.[1];
  if (hex?.length !== 32) return undefined;
  const decoded = Buffer.from(hex, "hex").toString("utf8");
  return /^(\d{14}Z)\0$/.exec(decoded)?.[1];
}

/** A legacy presence-only marker cannot authorize an item-bound value read. */
export function hasKeychainAccessMarker(
  file: string,
  itemModifiedAt: string | undefined,
): boolean {
  if (itemModifiedAt === undefined) {
    traceInput(file);
    return false;
  }
  const result = readJsonFileResult(file);
  if (result.status !== "success") return false;
  const marker = result.value;
  return (
    marker !== null &&
    typeof marker === "object" &&
    !Array.isArray(marker) &&
    (marker as Record<string, unknown>).version === 1 &&
    (marker as Record<string, unknown>).itemModifiedAt === itemModifiedAt
  );
}

/** Re-record the grant for the exact item version the user just approved. */
export function writeKeychainAccessMarkerBestEffort(
  file: string,
  itemModifiedAt: string | undefined,
): void {
  if (
    itemModifiedAt === undefined ||
    hasKeychainAccessMarker(file, itemModifiedAt)
  )
    return;
  try {
    ensurePrivateParent(file);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify({ version: 1, itemModifiedAt })}\n`, {
      mode: 0o600,
    });
    chmodSync(temp, 0o600);
    renameSync(temp, file);
    chmodSync(file, 0o600);
  } catch {
    return;
  }
}

/** Path of Muse's key-endpoint attempt ledger, beside the quota cache. */
export function museKeyReadLedgerPath(): string {
  return join(cacheDirPath(), "muse-key-reads.json");
}

function cacheDirPath(): string {
  const base = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(base, "quota-axi");
}

export function ensurePrivateParent(file: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
}

export function readJsonFile(file: string): unknown | undefined {
  const result = readJsonFileResult(file);
  return result.status === "success" ? result.value : undefined;
}

export function readJsonFileResult(file: string): JsonFileReadResult {
  traceInput(file);
  return readUntracedJsonFileResult(file);
}

/**
 * The same read without recording it as an input of the current reading, for
 * quota-axi's own state such as the cache, which every write changes.
 */
export function readUntracedJsonFile(file: string): unknown | undefined {
  const result = readUntracedJsonFileResult(file);
  return result.status === "success" ? result.value : undefined;
}

function readUntracedJsonFileResult(file: string): JsonFileReadResult {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if (errorCode(error) === "ENOENT") return { status: "missing" };
    return { status: "invalid", error: "file_read_error" };
  }
  try {
    return { status: "success", value: JSON.parse(text) };
  } catch {
    return { status: "invalid", error: "json_parse_error" };
  }
}

/**
 * Read at most `maxBytes + 1` bytes, so a caller can tell an oversized file from
 * one that fits without ever holding more than its own limit in memory.
 */
export async function readBoundedFile(
  path: string,
  maxBytes: number,
): Promise<Buffer> {
  traceInput(path);
  const file = await open(path, "r");
  try {
    const contents = new Uint8Array(maxBytes + 1);
    let offset = 0;
    while (offset < contents.byteLength) {
      const { bytesRead } = await file.read(
        contents,
        offset,
        contents.byteLength - offset,
        null,
      );
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return Buffer.from(contents.buffer, contents.byteOffset, offset);
  } finally {
    await file.close();
  }
}

function errorCode(error: unknown): string | undefined {
  return error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}
