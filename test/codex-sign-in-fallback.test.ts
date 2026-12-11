import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The default Codex home's sign-in is refused and the Pi login answers for it.
 * The card must name the account it shows, not the home that failed.
 */

const EXPIRED_TOKEN = `e30.${Buffer.from('{"exp":1}').toString("base64url")}.x`;

let root: string;

beforeEach(() => {
  vi.resetModules();
  root = mkdtempSync(join(tmpdir(), "quota-axi-codex-fallback-"));
  vi.stubEnv("CODEX_HOME", join(root, "selected"));
  vi.stubEnv("QUOTA_AXI_CODEX_HOMES", join(root, "work"));
  vi.stubEnv("PI_CODING_AGENT_DIR", join(root, "pi"));
  vi.stubEnv("XDG_CACHE_HOME", join(root, "cache"));
  vi.stubEnv("XDG_CONFIG_HOME", join(root, "config"));
  vi.doMock("../src/lib/process.js", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../src/lib/process.js")>()),
    findCommandPath: vi.fn(async () => undefined),
    terminateChild: vi.fn(),
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const token = (new Headers(init.headers).get("authorization") ?? "")
        .replace("Bearer ", "")
        .split("-")[0];
      if (token === "rejected" || token === EXPIRED_TOKEN)
        return new Response(null, { status: 401 });
      if (token === "limited") return new Response(null, { status: 429 });
      return new Response(
        JSON.stringify({
          plan_type: "business",
          account_id: `acct-${token}`,
          rate_limit: {
            primary_window: { used_percent: 40, reset_after_seconds: 3600 },
          },
        }),
      );
    }),
  );
  mkdirSync(join(root, "config", "quota-axi"), { recursive: true });
  writeFileSync(
    join(root, "config", "quota-axi", "config.json"),
    JSON.stringify({
      tui: {
        accountLabels: {
          [join(root, "selected")]: "Personal",
          [join(root, "work")]: "Work",
        },
      },
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/lib/process.js");
  rmSync(root, { recursive: true, force: true });
});

function writeHome(
  name: string,
  token: string,
  accountId: string,
  extra: Record<string, string> = {},
): void {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(
    join(root, name, "auth.json"),
    JSON.stringify({
      tokens: { access_token: token, account_id: accountId, ...extra },
    }),
  );
}

function writePiLogin(
  token: string,
  accountId: string,
  extra: Record<string, unknown> = {},
): void {
  mkdirSync(join(root, "pi"), { recursive: true });
  writeFileSync(
    join(root, "pi", "auth.json"),
    JSON.stringify({
      "openai-codex": {
        type: "oauth",
        access: token,
        accountId,
        expires: Date.now() + 3_600_000,
        ...extra,
      },
    }),
  );
}

async function run(...flags: string[]): Promise<string> {
  const { quotaCommand } = await import("../src/commands.js");
  return quotaCommand(
    ["--provider", "codex", "--no-credential-refresh", ...flags],
    undefined,
  );
}

describe("Codex default home that falls back to the Pi login", () => {
  it("names the account shown and says the home needs a sign-in", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "work-home", "acct-work");
    writePiLogin("work-pi", "acct-work");

    const tui = await run("--tui", "--once");

    expect(tui).toContain("codex · Work");
    expect(tui).not.toContain("Personal");
    expect(tui).toContain("default Codex home needs sign-in");
    expect(tui).toContain("fell back to the Pi login");
    expect(tui).toContain("run: codex login");
    // The failed home's lane id must not name the account either.
    expect(tui).not.toContain("account codex-home");
  });

  it("names it the Pi login when no listed home holds that account", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "other-home", "acct-other");
    writePiLogin("work-pi", "acct-work");

    const tui = await run("--tui", "--once");

    expect(tui).toContain("codex · Pi login");
    expect(tui).not.toContain("Personal");
  });

  it("keeps the home's name when the Pi login is the same account", async () => {
    writeHome("selected", "rejected-work", "acct-work");
    writeHome("work", "other-home", "acct-other");
    writePiLogin("work-pi", "acct-work");

    const tui = await run("--tui", "--once");

    expect(tui).toContain("codex · Personal");
    expect(tui).toContain("default Codex home needs sign-in");
  });

  it("says so in TOON and JSON", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "work-home", "acct-work");
    writePiLogin("work-pi", "acct-work");

    expect(await run()).toMatch(
      /sign_in_fallback,"?default Codex home needs sign-in · reading from pi:openai-codex"?,codex login/,
    );
    const json = JSON.parse(await run("--json"));
    expect(json.providers[0].state.signInFallback).toEqual({
      sameAccount: false,
    });
  });

  it("keeps the notice and the name on a reused cached reading", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "work-home", "acct-work");
    writePiLogin("work-pi", "acct-work");
    await run("--max-age", "5m");

    const tui = await run("--tui", "--once", "--max-age", "5m");

    const json = JSON.parse(await run("--json", "--max-age", "5m"));
    expect(json.providers[0].state.reused).toBe(true);
    expect(tui).not.toContain("Personal");
    expect(tui).toContain("default Codex home needs sign-in");
  });

  it("says a refreshable token expired, not that a sign-in is needed", async () => {
    writeHome("selected", EXPIRED_TOKEN, "acct-personal", {
      refresh_token: "synthetic",
    });
    writeHome("work", "work-home", "acct-work");
    writePiLogin("work-pi", "acct-work");

    await run("--max-age", "5m");
    for (const flags of [[], ["--max-age", "5m"]]) {
      const tui = await run("--tui", "--once", ...flags);
      expect(tui).toContain("codex · Work");
      expect(tui).toContain("default Codex home token expired");
      expect(tui).toContain("running codex renews it");
      expect(tui).not.toContain("sign-in");
      expect(tui).not.toContain("codex login");

      const toon = await run(...flags);
      expect(toon).toMatch(
        /sign_in_fallback,"?default Codex home token expired · running codex renews it · reading from pi:openai-codex"?,codex\n/,
      );
      const json = JSON.parse(await run("--json", ...flags));
      expect(json.providers[0].state.signInFallback).toEqual({
        sameAccount: false,
        tokenExpired: true,
      });
    }
  });

  it("drops the cached notice when the renewed login is only rate limited", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "other-home", "acct-other");
    writePiLogin("work-pi", "acct-work");
    await run();
    writeHome("selected", "limited-home", "acct-work");

    const json = JSON.parse(await run("--json"));
    const tui = await run("--tui", "--once");

    expect(json.providers[0].state.status).toBe("stale");
    expect(json.providers[0].state.signInFallback).toBeUndefined();
    expect(tui).toContain("codex · Personal");
    expect(tui).not.toContain("needs sign-in");
  });

  it.each([
    ["rate limited", "limited-pi", {}],
    [
      "expired",
      EXPIRED_TOKEN,
      { expires: Date.now() - 60_000, refresh: "synthetic" },
    ],
  ])(
    "drops the cached notice when the home login is gone and Pi is %s",
    async (_case, token, extra) => {
      writeHome("selected", "rejected-personal", "acct-personal");
      writeHome("work", "other-home", "acct-other");
      writePiLogin("work-pi", "acct-work");
      await run();
      rmSync(join(root, "selected", "auth.json"));
      writePiLogin(token, "acct-work", extra);

      const json = JSON.parse(await run("--json"));

      expect(json.providers[0].state.status).toBe("stale");
      expect(json.providers[0].state.signInFallback).toBeUndefined();
    },
  );

  it("restates a cached notice from the current refusal", async () => {
    writeHome("selected", "rejected-personal", "acct-personal");
    writeHome("work", "other-home", "acct-other");
    writePiLogin("work-pi", "acct-work");
    await run();
    writeHome("selected", EXPIRED_TOKEN, "acct-personal", {
      refresh_token: "synthetic",
    });
    writePiLogin(EXPIRED_TOKEN, "acct-work", {
      expires: Date.now() - 60_000,
      refresh: "synthetic",
    });

    const json = JSON.parse(await run("--json"));
    const tui = await run("--tui", "--once");

    expect(json.providers[0].state).toMatchObject({
      status: "stale",
      authStatus: "expired_refreshable",
      signInFallback: { sameAccount: false, tokenExpired: true },
    });
    expect(tui).toContain("codex · Pi login");
    expect(tui).not.toContain("needs sign-in");
  });

  it("marks a cached Pi reading taken before the home had a login", async () => {
    writeHome("work", "other-home", "acct-other");
    writePiLogin("work-pi", "acct-work");
    await run();
    writeHome("selected", EXPIRED_TOKEN, "acct-personal", {
      refresh_token: "synthetic",
    });
    writePiLogin(EXPIRED_TOKEN, "acct-work", {
      expires: Date.now() - 60_000,
      refresh: "synthetic",
    });

    const json = JSON.parse(await run("--json"));
    const tui = await run("--tui", "--once");

    expect(json.providers[0].state).toMatchObject({
      status: "stale",
      signInFallback: { sameAccount: false, tokenExpired: true },
    });
    expect(tui).toContain("codex · Pi login");
    expect(tui).not.toContain("Personal");
  });

  it.each([
    [
      "moves to another account",
      "acct-work",
      "acct-personal",
      false,
      "Pi login",
    ],
    [
      "moves to the cached account",
      "acct-personal",
      "acct-work",
      true,
      "Personal",
    ],
    ["no longer names an account", "acct-work", "", false, "Pi login"],
  ])(
    "names a cached Pi reading by the current home account when the home %s",
    async (_case, before, after, sameAccount, name) => {
      writeHome("selected", "rejected-home", before);
      writeHome("work", "other-home", "acct-other");
      writePiLogin("work-pi", "acct-work");
      await run();
      writeHome("selected", EXPIRED_TOKEN, after, {
        refresh_token: "synthetic",
      });
      writePiLogin(EXPIRED_TOKEN, "acct-work", {
        expires: Date.now() - 60_000,
        refresh: "synthetic",
      });

      const json = JSON.parse(await run("--json"));
      const tui = await run("--tui", "--once");

      expect(json.providers[0].state).toMatchObject({
        status: "stale",
        signInFallback: { sameAccount, tokenExpired: true },
      });
      expect(tui).toContain(`codex · ${name}`);
    },
  );

  it.each(["missing", "without a token"])(
    "claims nothing about a default home login that is %s",
    async (home) => {
      if (home !== "missing") writeHome("selected", "", "acct-personal");
      writeHome("work", "other-home", "acct-other");
      writePiLogin("work-pi", "acct-work");

      const json = JSON.parse(await run("--json", "--full"));

      expect(json.providers[0].source).toBe("pi:openai-codex");
      expect(json.providers[0].state.signInFallback).toBeUndefined();
    },
  );

  it("says nothing when the default home answers", async () => {
    writeHome("selected", "personal-home", "acct-personal");
    writeHome("work", "work-home", "acct-work");
    writePiLogin("work-pi", "acct-work");

    const tui = await run("--tui", "--once");

    expect(tui).toContain("codex · Personal");
    expect(tui).not.toContain("sign-in");
  });
});
