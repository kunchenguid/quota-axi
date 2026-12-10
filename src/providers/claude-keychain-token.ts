import { chmodSync, existsSync, renameSync, writeFileSync } from "node:fs";
import {
  CLAUDE_TOKEN_KEYCHAIN_SOURCE,
  type ClaudeKeychainTokenSource,
} from "../lib/claude-profile.js";
import {
  claudeTokenKeychainAccessMarkerPath,
  ensurePrivateParent,
} from "../lib/fs.js";
import { traceInput } from "../lib/input-trace.js";
import { execFileText } from "../lib/process.js";
import { usableLiteralSecret } from "../lib/secret.js";
import type { AuthSourceReport } from "../types.js";

export { CLAUDE_TOKEN_KEYCHAIN_SOURCE };

const VALUE_READ_TIMEOUT_MS = 60_000;
const PRESENCE_TIMEOUT_MS = 5_000;
/** `security` exit 44 is cannot-reach or not-found; it never proves absence. */
const ITEM_UNREACHABLE_EXIT_CODE = 44;
/** A bearer as it can be sent in a header: printable ASCII, no whitespace. */
const BEARER = /^[\x21-\x7e]+$/;

export type ClaudeKeychainTokenState =
  | { status: "available"; token: string }
  | {
      status: "skipped" | "invalid";
      source: AuthSourceReport;
      /** Presence could not be established either way. */
      degraded?: boolean;
    };

/**
 * Read the one Keychain item the user mapped to a Claude profile.
 *
 * Consent follows every other Keychain value read: the value is read only
 * with `--allow-keychain-prompt` or under the non-secret marker an earlier
 * approved read of this exact item left. Otherwise only the item's presence is
 * checked, which reads no value and cannot prompt. The item is always named by
 * its exact service and account; nothing is searched for.
 *
 * The value is returned for the one request it authenticates and for a
 * one-way cache digest. It is never logged, rendered, or written anywhere.
 */
export async function readClaudeKeychainToken(
  item: ClaudeKeychainTokenSource,
  allowKeychainPrompt: boolean,
): Promise<ClaudeKeychainTokenState> {
  if (process.platform !== "darwin")
    return skipped("keychain_unsupported_platform");
  const marker = claudeTokenKeychainAccessMarkerPath(
    item.service,
    item.account,
  );
  traceInput(marker);
  const selector = ["-a", item.account, "-s", item.service];
  if (!allowKeychainPrompt && !existsSync(marker)) {
    try {
      await execFileText(
        "security",
        ["find-generic-password", ...selector],
        PRESENCE_TIMEOUT_MS,
      );
    } catch (error) {
      return skipped(
        exitCode(error) === ITEM_UNREACHABLE_EXIT_CODE
          ? "keychain_unreachable"
          : "keychain_presence_check_failed",
        { degraded: true },
      );
    }
    return skipped("keychain_prompt_required", { credentialPresent: true });
  }

  let value: string;
  try {
    value = await execFileText(
      "security",
      ["find-generic-password", ...selector, "-w"],
      VALUE_READ_TIMEOUT_MS,
    );
  } catch (error) {
    const failure = error as { killed?: boolean; signal?: string | null };
    if (failure.killed || failure.signal)
      return skipped("keychain_prompt_timeout", { credentialPresent: true });
    if (exitCode(error) === ITEM_UNREACHABLE_EXIT_CODE)
      return skipped("keychain_unreachable", { degraded: true });
    return skipped("keychain_access_denied", { credentialPresent: true });
  }
  writeAccessMarkerBestEffort(marker);
  const token = usableLiteralSecret(value.trim());
  if (!token || !BEARER.test(token))
    return {
      status: "invalid",
      source: {
        source: CLAUDE_TOKEN_KEYCHAIN_SOURCE,
        status: "invalid",
        credentialPresent: true,
      },
    };
  return { status: "available", token };
}

function skipped(
  error: string,
  evidence: { credentialPresent?: true; degraded?: true } = {},
): ClaudeKeychainTokenState {
  return {
    status: "skipped",
    ...(evidence.degraded ? { degraded: true } : {}),
    source: {
      source: CLAUDE_TOKEN_KEYCHAIN_SOURCE,
      status: "skipped",
      error,
      ...(evidence.credentialPresent ? { credentialPresent: true } : {}),
    },
  };
}

function exitCode(error: unknown): number | string | null | undefined {
  return (error as { code?: number | string | null }).code;
}

function writeAccessMarkerBestEffort(file: string): void {
  try {
    if (existsSync(file)) return;
    ensurePrivateParent(file);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, "granted\n", { mode: 0o600 });
    chmodSync(temp, 0o600);
    renameSync(temp, file);
    chmodSync(file, 0o600);
  } catch {
    return;
  }
}
