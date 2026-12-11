import { access, stat } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { findCommandPath } from "../../src/lib/process.js";

vi.mock("node:fs/promises", () => ({
  access: vi.fn(async () => undefined),
  stat: vi.fn(async () => ({ isFile: () => true })),
}));

describe("findCommandPath with WSL PATH entries", () => {
  beforeEach(() => {
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    vi.stubEnv("WSL_DISTRO_NAME", "");
    vi.stubEnv("WSL_INTEROP", "");
    vi.mocked(stat).mockClear();
    vi.mocked(access).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each(["WSL_DISTRO_NAME", "WSL_INTEROP"])(
    "skips drive entries when %s is set and finds a Linux executable",
    async (variable) => {
      vi.stubEnv(variable, "active");
      vi.stubEnv("PATH", '"/mnt/c/Windows":/mnt/d:/usr/local/bin');

      await expect(findCommandPath("tool")).resolves.toBe(
        "/usr/local/bin/tool",
      );
      expect(stat).toHaveBeenCalledTimes(1);
      expect(stat).toHaveBeenCalledWith("/usr/local/bin/tool");
      expect(access).toHaveBeenCalledTimes(1);
    },
  );

  it("keeps explicit drive paths", async () => {
    vi.stubEnv("WSL_INTEROP", "active");
    vi.stubEnv("PATH", "/usr/bin");

    await expect(findCommandPath("/mnt/c/foo/tool")).resolves.toBe(
      "/mnt/c/foo/tool",
    );
    expect(stat).toHaveBeenCalledWith("/mnt/c/foo/tool");
  });

  it("keeps drive entries outside WSL", async () => {
    vi.stubEnv("PATH", "/mnt/c/bin:/usr/bin");

    await expect(findCommandPath("tool")).resolves.toBe("/mnt/c/bin/tool");
    expect(stat).toHaveBeenCalledWith("/mnt/c/bin/tool");
  });

  it("keeps non-drive mount entries under WSL", async () => {
    vi.stubEnv("WSL_INTEROP", "active");
    vi.stubEnv("PATH", "/mnt/data/bin:/usr/bin");

    await expect(findCommandPath("tool")).resolves.toBe("/mnt/data/bin/tool");
    expect(stat).toHaveBeenCalledWith("/mnt/data/bin/tool");
  });

  it("keeps drive entries on non-Linux platforms", async () => {
    vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    vi.stubEnv("WSL_INTEROP", "active");
    vi.stubEnv("PATH", "/mnt/c/bin:/usr/bin");

    await expect(findCommandPath("tool")).resolves.toBe("/mnt/c/bin/tool");
  });
});
