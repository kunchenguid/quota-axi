import { createHash } from "node:crypto";
import { chmodSync, renameSync, writeFileSync } from "node:fs";
import { withLockSync } from "../lib/fetch-lock.js";
import {
  claudeVendorBackoffLedgerPath,
  ensurePrivateParent,
  readUntracedJsonFile,
} from "../lib/fs.js";

/**
 * How long quota-axi stays away from a Claude vendor surface that refused a
 * credential without saying for how long: a 429 with no usable `Retry-After`,
 * or a 403 that is not a credential verdict. It is quota-axi's own politeness
 * interval, equal to the `--tui` default refresh, and is never published as a
 * vendor `retryAfter`.
 */
export const CLAUDE_VENDOR_BACKOFF_FLOOR_MS = 5 * 60_000;

/**
 * How long a mapped token's exact usage-scope denial is remembered. A token's
 * scope does not change, and the record is keyed by a digest of that token, so
 * the usage endpoint is asked again only once a day to re-establish it.
 */
export const CLAUDE_USAGE_SCOPE_MEMO_MS = 24 * 60 * 60_000;

/** No vendor `Retry-After` is honored further ahead than this. */
const MAX_BACKOFF_MS = 7 * 24 * 60 * 60_000;

/** Which vendor answer a back-off replays. A class, never a response body. */
export type ClaudeBackoffKind =
  | "usage_rate_limited"
  | "usage_forbidden"
  | "native_rate_limited"
  | "native_unavailable";

export type ClaudeBackoff = {
  kind: ClaudeBackoffKind;
  /** Epoch milliseconds before which the surface is not asked again. */
  until: number;
  /** Whether `until` is the vendor's own `Retry-After`, so it may be published. */
  vendorRetryAfter: boolean;
};

const LEDGER_SCHEMA_VERSION = 1;
const KEY = /^[a-f0-9]{64}$/;
const KINDS: readonly ClaudeBackoffKind[] = [
  "usage_rate_limited",
  "usage_forbidden",
  "native_rate_limited",
  "native_unavailable",
];

type Ledger = {
  backoff: Map<string, ClaudeBackoff>;
  usageScopeDenied: Map<string, number>;
};

/**
 * The ledger key for one credential on one vendor surface. `contextId` is the
 * opaque cache context of the lane or mapped token, so the key names no path,
 * account, or credential.
 */
export function claudeBackoffKey(contextId: string, surface: string): string {
  return createHash("sha256")
    .update(JSON.stringify(["claude-vendor-backoff-v1", contextId, surface]))
    .digest("hex");
}

/**
 * The back-off still in force for `key`, if any. A record further ahead than
 * the longest interval quota-axi honors (a clock that moved back) is ignored
 * rather than obeyed forever.
 */
export function activeClaudeBackoff(
  key: string,
  now: number = Date.now(),
): ClaudeBackoff | undefined {
  try {
    const entry = readLedger().backoff.get(key);
    return entry && entry.until > now && entry.until - now <= MAX_BACKOFF_MS
      ? entry
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Record that the vendor refused `key`. A usable future `Retry-After` is kept
 * as the vendor gave it (bounded to seven days); anything else gets the fixed
 * floor. Best effort: a ledger that cannot be written costs only a repeated
 * request, never a failed read.
 */
export function recordClaudeBackoff(
  key: string,
  kind: ClaudeBackoffKind,
  retryAfter: string | undefined,
  now: number = Date.now(),
): void {
  if (!KEY.test(key)) return;
  const vendorUntil = retryAfter ? Date.parse(retryAfter) : Number.NaN;
  const vendorRetryAfter = Number.isFinite(vendorUntil) && vendorUntil > now;
  const until = vendorRetryAfter
    ? Math.min(vendorUntil, now + MAX_BACKOFF_MS)
    : now + CLAUDE_VENDOR_BACKOFF_FLOOR_MS;
  mutateLedger(now, (ledger) => {
    ledger.backoff.set(key, { kind, until, vendorRetryAfter });
  });
}

/** Whether `key`'s exact usage-scope denial was established recently enough. */
export function claudeUsageScopeDenied(
  key: string,
  now: number = Date.now(),
): boolean {
  try {
    const at = readLedger().usageScopeDenied.get(key);
    return at !== undefined && scopeMemoCurrent(at, now);
  } catch {
    return false;
  }
}

/** Remember that the usage endpoint answered `key` with the exact scope denial. */
export function recordClaudeUsageScopeDenied(
  key: string,
  now: number = Date.now(),
): void {
  if (!KEY.test(key)) return;
  mutateLedger(now, (ledger) => {
    ledger.usageScopeDenied.set(key, now);
  });
}

function scopeMemoCurrent(at: number, now: number): boolean {
  return Math.abs(now - at) < CLAUDE_USAGE_SCOPE_MEMO_MS;
}

function mutateLedger(now: number, change: (ledger: Ledger) => void): void {
  try {
    const file = claudeVendorBackoffLedgerPath();
    ensurePrivateParent(file);
    withLockSync(`${file}.lock`, () => {
      const ledger = readLedger();
      for (const [key, entry] of ledger.backoff)
        if (entry.until <= now) ledger.backoff.delete(key);
      for (const [key, at] of ledger.usageScopeDenied)
        if (!scopeMemoCurrent(at, now)) ledger.usageScopeDenied.delete(key);
      change(ledger);
      writeLedger(file, ledger);
    });
  } catch {
    return;
  }
}

function readLedger(): Ledger {
  const ledger: Ledger = { backoff: new Map(), usageScopeDenied: new Map() };
  const payload = objectValue(
    readUntracedJsonFile(claudeVendorBackoffLedgerPath()),
  );
  if (!payload || payload.schemaVersion !== LEDGER_SCHEMA_VERSION)
    return ledger;
  for (const [key, raw] of Object.entries(objectValue(payload.backoff) ?? {})) {
    const entry = objectValue(raw);
    const kind = KINDS.find((value) => value === entry?.kind);
    const until =
      typeof entry?.until === "string" ? Date.parse(entry.until) : Number.NaN;
    if (!KEY.test(key) || !kind || !Number.isFinite(until)) continue;
    ledger.backoff.set(key, {
      kind,
      until,
      vendorRetryAfter: entry?.vendorRetryAfter === true,
    });
  }
  for (const [key, raw] of Object.entries(
    objectValue(payload.usageScopeDenied) ?? {},
  )) {
    const at = typeof raw === "string" ? Date.parse(raw) : Number.NaN;
    if (KEY.test(key) && Number.isFinite(at))
      ledger.usageScopeDenied.set(key, at);
  }
  return ledger;
}

function writeLedger(file: string, ledger: Ledger): void {
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(
    temp,
    `${JSON.stringify(
      {
        schemaVersion: LEDGER_SCHEMA_VERSION,
        backoff: Object.fromEntries(
          [...ledger.backoff].map(([key, entry]) => [
            key,
            {
              kind: entry.kind,
              until: new Date(entry.until).toISOString(),
              ...(entry.vendorRetryAfter ? { vendorRetryAfter: true } : {}),
            },
          ]),
        ),
        usageScopeDenied: Object.fromEntries(
          [...ledger.usageScopeDenied].map(([key, at]) => [
            key,
            new Date(at).toISOString(),
          ]),
        ),
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  chmodSync(temp, 0o600);
  renameSync(temp, file);
  chmodSync(file, 0o600);
}

function objectValue(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
