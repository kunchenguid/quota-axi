import { createHash } from "node:crypto";

/**
 * The cache identity the Gemini reading this process produced belongs to, or
 * `undefined` when nothing has claimed one yet.
 *
 * The Gemini slot is shared by every Gemini CLI home, Google account, and Code
 * Assist project this host can read, so the slot name says nothing about whose
 * windows a snapshot holds. The cache writer reads this stamp rather than
 * deriving an identity for itself, so a snapshot is reused only for the login
 * that actually produced it.
 */
let readingContextId: string | undefined;

/**
 * Claims the identity a snapshot written from here on belongs to. Publish as
 * soon as the signed-in account is known, so a failed read can still serve
 * that same login's own stale snapshot and no other.
 */
export function publishGeminiReadingContextId(contextId: string): void {
  readingContextId = contextId;
}

/** Drop any previously published identity so a later reading cannot inherit it. */
export function clearGeminiReadingContextId(): void {
  readingContextId = undefined;
}

export function geminiReadingContextId(): string | undefined {
  return readingContextId;
}

/**
 * Opaque SHA-256 of the Gemini configuration directory, the active account the
 * Gemini CLI recorded there, and the configured Code Assist project. The email
 * never enters the cache in the clear.
 *
 * The access token is deliberately not part of it: the Gemini CLI renews that
 * token about hourly, and the account it belongs to does not change when it
 * does. Switching `GEMINI_CLI_HOME`, the signed-in account, or the project
 * yields a different identity, which is a cache miss rather than one login's
 * windows served for another.
 */
export function geminiCacheContextId(
  configDir: string,
  email: string,
  projectId: string | undefined,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "gemini-login-v1",
        configDir,
        normalizeGeminiAccountEmail(email),
        projectId ?? "",
      ]),
    )
    .digest("hex");
}

/** Google account emails compare case-insensitively. */
export function normalizeGeminiAccountEmail(email: string): string {
  return email.trim().toLowerCase();
}
