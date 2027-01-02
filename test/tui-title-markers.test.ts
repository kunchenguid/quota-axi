import { describe, expect, it } from "vitest";
import { renderQuotaTui } from "../src/tui.js";
import type { ProviderId, QuotaAxiResponse } from "../src/types.js";

function title(
  plan: string,
  stale: boolean,
  reused: boolean,
  lane: { provider?: ProviderId; label?: string; device?: string } = {},
): string {
  const response: QuotaAxiResponse = {
    generatedAt: "2026-01-01T00:10:00.000Z",
    schemaVersion: 5,
    providers: [
      {
        provider: lane.provider ?? "codex",
        ...(lane.device ? { device: lane.device } : {}),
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
  return renderQuotaTui(response, {
    columns: 80,
    accountLabels: [lane.label],
  })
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

  it.each([
    { stale: true, reused: false, markers: "stale" },
    { stale: false, reused: true, markers: "reused 10m" },
    { stale: true, reused: true, markers: "stale · reused 10m" },
  ])(
    "keeps $markers whole at every plan length",
    ({ stale, reused, markers }) => {
      for (let length = 1; length <= 40; length += 1) {
        const line = title("p".repeat(length), stale, reused);

        expect(line).toMatch(/^╭─ [●◐] codex ─+ p/);
        expect(line.endsWith(` · ${markers} ─╮`)).toBe(true);
        expect([...line]).toHaveLength(49);
      }
    },
  );

  it("drops the separator when only the markers fit beside a label", () => {
    expect(
      title("max", false, true, { provider: "codex", label: "w".repeat(20) }),
    ).toBe(`╭─ ● codex · ${"w".repeat(20)} ─ reused 10m ─╮`);
  });

  it("shortens the label only as far as the markers need", () => {
    expect(
      title("max", false, true, { provider: "claude", label: "w".repeat(20) }),
    ).toBe(`╭─ ● claude · ${"w".repeat(18)}… ─ reused 10m ─╮`);
  });

  it("keeps the longest provider id and both markers beside a long label", () => {
    const line = title("max", true, true, {
      provider: "opencode-go",
      label: "w".repeat(20),
    });

    expect(line).toMatch(/^╭─ ◐ opencode-go · w+… ─ stale · reused 10m ─╮$/);
    expect([...line]).toHaveLength(49);
  });

  it("cuts the lane label before the device name", () => {
    expect(
      title("max", false, true, {
        provider: "claude",
        label: "work-team-account",
        device: "Desktop",
      }),
    ).toBe("╭─ ● claude · work-tea… · Desktop ─ reused 10m ─╮");
    for (const device of ["Desktop-home", "Desktop-office"]) {
      expect(
        title("max", false, false, { label: "w".repeat(20), device }),
      ).toContain(`… · ${device} ─`);
    }
  });

  it("names the device on each --full footer line", () => {
    const response: QuotaAxiResponse = {
      generatedAt: "2026-01-01T00:10:00.000Z",
      schemaVersion: 5,
      providers: ["Laptop", "Desktop"].map((device) => ({
        provider: "codex",
        device,
        windows: [],
        state: { status: "fresh", stale: false, sourcesTried: ["oauth"] },
      })),
    };
    const output = renderQuotaTui(response, { columns: 80, full: true });

    expect(output).toContain("codex · Laptop · tried oauth");
    expect(output).toContain("codex · Desktop · tried oauth");
  });

  it("leaves a title that fits as it was", () => {
    expect(title("plus", true, false)).toMatch(/─ plus · oauth · stale ─╮$/);
    expect(title("plus", false, false)).toMatch(/─ plus · oauth ─╮$/);
  });
});
