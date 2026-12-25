import { describe, expect, it, vi } from "vitest";
import {
  createQwenAdapter,
  normalizeQwenCatalogue,
  resolveQwenCredentials,
} from "../../src/providers/qwen.js";

const OPTIONS = { allowKeychainPrompt: false, refreshCredentials: false };
const KEY = "synthetic-qwen-token-plan-key";

const CATALOGUE = {
  object: "list",
  data: [
    { id: "qwen3.8-max", object: "model" },
    { id: "deepseek-v4.1-flash-1214", object: "model" },
    { id: "glm-5.3", object: "model" },
    { id: "deepseek-v4.1-flash-1214", object: "model" },
  ],
};

describe("QwenCloud Token Plan provider", () => {
  it("resolves the key from QWENCLOUD_TOKEN_PLAN_API_KEY only", () => {
    const resolutions = resolveQwenCredentials({
      QWENCLOUD_TOKEN_PLAN_API_KEY: KEY,
    }, "/missing/auth.json");
    expect(resolutions).toEqual([
      expect.objectContaining({
        status: "available",
        source: "env:QWENCLOUD_TOKEN_PLAN_API_KEY",
      }),
      {
        status: "missing",
        source: "pi:qwen",
        path: "/missing/auth.json",
      },
    ]);
    expect(resolveQwenCredentials({}, "/missing/auth.json")).toEqual([
      {
        status: "missing",
        source: "env:QWENCLOUD_TOKEN_PLAN_API_KEY",
      },
      {
        status: "missing",
        source: "pi:qwen",
        path: "/missing/auth.json",
      },
    ]);
  });

  it("lists the live model catalogue as model-kind windows and never invents quota", async () => {
    const request = vi.fn(async () => {
      return new Response(JSON.stringify(CATALOGUE), {
        headers: { "content-type": "application/json" },
      });
    });

    const report = await createQwenAdapter({
      credential: () => ({
        status: "available",
        key: KEY,
        source: "env:QWENCLOUD_TOKEN_PLAN_API_KEY",
      }),
      fetch: request,
      now: () => Date.parse("2026-12-15T17:26:00.000Z"),
    }).fetchQuota(OPTIONS);

    expect(report).toMatchObject({
      provider: "qwen",
      source: "api",
      state: {
        status: "fresh",
        stale: false,
        refreshedAt: "2026-12-15T17:26:00.000Z",
      },
      attempts: [{ source: "env:QWENCLOUD_TOKEN_PLAN_API_KEY", status: "success" }],
    });
    // One honest model-kind row per distinct catalogue entry, in wire order:
    // duplicates collapse, and NO percent, reset, or spend field is asserted
    // because the compatible-mode gateway exposes no usage route.
    expect(report.windows).toEqual([
      { id: "model:qwen3.8-max", label: "qwen3.8-max", kind: "model" },
      {
        id: "model:deepseek-v4.1-flash-1214",
        label: "deepseek-v4.1-flash-1214",
        kind: "model",
      },
      { id: "model:glm-5.3", label: "glm-5.3", kind: "model" },
    ]);
    expect(JSON.stringify(report)).not.toContain(KEY);
    expect(request).toHaveBeenCalledOnce();
    const init = request.mock.calls[0][1];
    expect(new Headers(init?.headers).get("authorization")).toBe(
      "Bearer " + KEY,
    );
    expect(JSON.stringify(report)).not.toContain("percentRemaining");
  });

  it("refuses a malformed or empty catalogue instead of guessing", () => {
    expect(() => normalizeQwenCatalogue({})).toThrow(
      "qwen_catalogue_malformed_json",
    );
    expect(() => normalizeQwenCatalogue({ data: [{ nope: true }] })).toThrow(
      "qwen_catalogue_malformed_json",
    );
    expect(() => normalizeQwenCatalogue({ data: [] })).toThrow(
      "qwen_catalogue_empty",
    );
  });

  it("reports auth_required without the credential and never fabricates a row", async () => {
    const request = vi.fn();
    const report = await createQwenAdapter({
      credential: () => ({
        status: "missing",
        source: "env:QWENCLOUD_TOKEN_PLAN_API_KEY",
        path: "env",
      }),
      fetch: request,
      now: () => Date.parse("2026-12-15T17:26:00.000Z"),
    }).fetchQuota(OPTIONS);

    expect(report.state.status).toBe("auth_required");
    expect(report.windows).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(JSON.stringify(report)).not.toContain(KEY);
  });
});
