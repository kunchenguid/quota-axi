import { afterEach, describe, expect, it, vi } from "vitest";

import { main } from "../src/cli.js";
import { PROVIDERS } from "../src/providers/index.js";
import type {
  ProviderAdapter,
  ProviderId,
  ProviderQuota,
} from "../src/types.js";

const originalClaude = PROVIDERS.claude;
const originalCodex = PROVIDERS.codex;
const originalCursor = PROVIDERS.cursor;
const originalCopilot = PROVIDERS.copilot;
const originalGrok = PROVIDERS.grok;
const originalKimi = PROVIDERS.kimi;
const originalMinimax = PROVIDERS.minimax;
const originalMimo = PROVIDERS.mimo;

afterEach(() => {
  PROVIDERS.claude = originalClaude;
  PROVIDERS.codex = originalCodex;
  PROVIDERS.cursor = originalCursor;
  PROVIDERS.copilot = originalCopilot;
  PROVIDERS.grok = originalGrok;
  PROVIDERS.kimi = originalKimi;
  PROVIDERS.minimax = originalMinimax;
  PROVIDERS.mimo = originalMimo;
  process.exitCode = undefined;
  vi.unstubAllEnvs();
});

describe("models command", () => {
  it("emits filtered JSON model evidence and compact TOON", async () => {
    PROVIDERS.claude = adapter({
      provider: "claude",
      label: "Claude",
      source: "oauth",
      windows: [
        {
          id: "model:fable",
          label: "Fable week",
          kind: "model",
          percentUsed: 20,
          percentRemaining: 80,
        },
      ],
      state: { status: "fresh", stale: false, sourcesTried: ["oauth"] },
    });

    const json = JSON.parse(
      await capture([
        "models",
        "--provider",
        "claude",
        "--intelligence",
        "high",
        "--json",
      ]),
    );
    expect(json).toMatchObject({
      schemaVersion: 1,
      catalog: { version: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
    });
    expect(json.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "claude",
          id: "claude-opus-4-5",
          intelligence: "high",
          quotaScopes: ["model:fable"],
          state: { status: "fresh", stale: false },
        }),
      ]),
    );
    expect(json.models).toHaveLength(2);

    const sorted = JSON.parse(
      await capture([
        "models",
        "--provider",
        "claude",
        "--sort",
        "runway",
        "--json",
      ]),
    );
    expect(sorted.sort).toMatchObject({ key: "runway" });
    expect(sorted.sort.tieGroups).toContainEqual([
      { provider: "claude", id: "claude-haiku-5-5" },
      { provider: "claude", id: "claude-opus-4-5" },
      { provider: "claude", id: "claude-sonnet-4-5" },
    ]);

    const toon = await capture(["models", "--provider", "claude"]);
    expect(toon).toContain("models[");
    expect(toon).toContain("claude-opus-4-5");
    expect(toon).toContain(
      "Default model order is deterministic and non-preferential",
    );
  });

  it("rejects unsupported model filters and comparators as usage errors", async () => {
    const intelligence = await capture([
      "models",
      "--intelligence",
      "frontier",
    ]);
    expect(intelligence).toContain(
      "--intelligence requires high, medium, or low",
    );
    expect(process.exitCode).toBe(2);

    process.exitCode = undefined;
    const sort = await capture(["models", "--sort", "cost"]);
    expect(sort).toContain("Supported sort keys: runway");
    expect(process.exitCode).toBe(2);
  });

  it("fetches repeated provider scopes once and emits distinct unmatched scopes", async () => {
    let fetches = 0;
    const quota: ProviderQuota = {
      provider: "claude",
      label: "Claude",
      source: "oauth",
      windows: [
        {
          id: "model:unmapped",
          label: "Unmapped",
          kind: "model",
        },
      ],
      state: { status: "fresh", stale: false, sourcesTried: ["oauth"] },
    };
    PROVIDERS.claude = {
      ...adapter(quota),
      async fetchQuota() {
        fetches++;
        return quota;
      },
    };

    const json = JSON.parse(
      await capture(["models", "--provider", "claude,claude", "--json"]),
    );
    expect(fetches).toBe(1);
    expect(json.unmatchedWindowIds).toEqual(["claude/model:unmapped"]);
  });

  it("joins current Codex models to the account window and keeps the bengalfox mapping", async () => {
    const addedModels = [
      "gpt-6.3-astra",
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-sol",
      "gpt-6.1-terra",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
    ].map((id) =>
      expect.objectContaining({
        provider: "codex",
        id,
        quotaScopes: ["all_models"],
      }),
    );
    PROVIDERS.codex = adapter({
      provider: "codex",
      label: "Codex",
      source: "oauth",
      windows: [
        {
          id: "weekly",
          label: "week",
          kind: "weekly",
          percentUsed: 5,
          percentRemaining: 95,
        },
      ],
      state: { status: "fresh", stale: false, sourcesTried: ["oauth"] },
    });

    const accountWide = JSON.parse(
      await capture(["models", "--provider", "codex", "--json"]),
    );
    expect(accountWide.models).toEqual(expect.arrayContaining(addedModels));
    expect(accountWide.unmatchedWindowIds).toBeUndefined();

    PROVIDERS.codex = adapter({
      provider: "codex",
      label: "Codex",
      source: "oauth",
      windows: [
        {
          id: "weekly",
          label: "week",
          kind: "weekly",
          percentUsed: 5,
          percentRemaining: 95,
        },
        {
          id: "model:codex_bengalfox",
          label: "GPT-5.3-Codex",
          kind: "model",
          percentUsed: 10,
          percentRemaining: 90,
        },
      ],
      state: { status: "fresh", stale: false, sourcesTried: ["oauth"] },
    });

    const mapped = JSON.parse(
      await capture(["models", "--provider", "codex", "--json"]),
    );
    expect(mapped.models).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          provider: "codex",
          id: "gpt-5.3-codex",
          quotaScopes: ["model:codex_bengalfox"],
        }),
        ...addedModels,
      ]),
    );
    expect(mapped.unmatchedWindowIds).toBeUndefined();
  });

  it("validates Codex homes when Claude swap is enabled", async () => {
    vi.stubEnv("QUOTA_AXI_CLAUDE_SWAP", "1");
    vi.stubEnv("QUOTA_AXI_CODEX_HOMES", "relative-home");

    const output = await capture(["models", "--provider", "codex"]);

    expect(output).toContain("error:");
    expect(output).toContain("QUOTA_AXI_CODEX_HOMES entry");
    expect(output).toContain("is not an absolute path");
    expect(process.exitCode).toBe(2);
  });

  it("fails when every catalog provider fails and rejects non-catalog scopes", async () => {
    for (const provider of [
      "claude",
      "codex",
      "grok",
      "kimi",
      "minimax",
      "mimo",
    ] as const) {
      PROVIDERS[provider] = adapter(failedQuota(provider));
    }
    PROVIDERS.cursor = adapter({
      provider: "cursor",
      label: "Cursor",
      source: "api",
      windows: [],
      state: { status: "fresh", stale: false, sourcesTried: ["api"] },
    });

    const json = JSON.parse(await capture(["models", "--json"]));
    expect(json.models).toHaveLength(25);
    expect(process.exitCode).toBe(1);

    process.exitCode = undefined;
    const unsupported = await capture(["models", "--provider", "cursor"]);
    expect(unsupported).toContain("models does not support provider: cursor");
    expect(process.exitCode).toBe(2);
  });
});

async function capture(argv: string[]): Promise<string> {
  const chunks: string[] = [];
  await main({
    argv,
    binPath: "quota-axi",
    stdout: { write: (chunk) => chunks.push(String(chunk)) },
  });
  return chunks.join("");
}

function adapter(quota: ProviderQuota): ProviderAdapter {
  return {
    id: quota.provider,
    label: quota.label,
    async fetchQuota() {
      return quota;
    },
    async inspectAuth() {
      return { provider: quota.provider, sources: [] };
    },
  };
}

function failedQuota(provider: ProviderId): ProviderQuota {
  return {
    provider,
    label: provider,
    source: "unavailable",
    windows: [],
    state: {
      status: "unavailable",
      stale: false,
      sourcesTried: ["unavailable"],
    },
  };
}
