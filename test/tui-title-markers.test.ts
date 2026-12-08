import { describe, expect, it } from "vitest";
import { renderQuotaTui } from "../src/tui.js";
import type { QuotaAxiResponse } from "../src/types.js";

function title(plan: string, stale: boolean, reused: boolean): string {
  const response: QuotaAxiResponse = {
    generatedAt: "2026-01-01T00:10:00.000Z",
    schemaVersion: 5,
    providers: [
      {
        provider: "codex",
        source: "oauth",
        plan,
        windows: [],
        state: {
          status: stale ? "stale" : "fresh",
          stale,
          ...(reused
            ? { reused: true, refreshedAt: "2026-01-01T00:00:00.000Z" }
            : {}),
        },
      },
    ],
  };
  return renderQuotaTui(response, { columns: 80 })
    .split("\n")
    .find((line) => line.startsWith("╭"))!;
}

describe("--tui card title with a long plan name", () => {
  it("keeps the stale and reused markers and cuts the plan instead", () => {
    const line = title("self_serve_business_prolite", true, true);

    expect(line).toContain("· stale · reused 10m ─╮");
    expect(line).toContain("self_serve");
    expect([...line]).toHaveLength(49);
  });

  it("leaves a title that fits as it was", () => {
    expect(title("plus", true, false)).toMatch(/─ plus · oauth · stale ─╮$/);
    expect(title("plus", false, false)).toMatch(/─ plus · oauth ─╮$/);
  });
});
