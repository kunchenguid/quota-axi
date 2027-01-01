import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findCommandPath } from "../../src/lib/process.js";

const probed = vi.hoisted(() => [] as string[]);

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    stat: (async (
      file: Parameters<typeof actual.stat>[0],
      options?: Parameters<typeof actual.stat>[1],
    ) => {
      probed.push(String(file));
      return actual.stat(file, options);
    }) as typeof actual.stat,
  };
});

const originalPath = process.env.PATH;
const originalWslDistro = process.env.WSL_DISTRO_NAME;
const originalWslInterop = process.env.WSL_INTEROP;
let tempDir: string | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  if (originalPath === undefined) delete process.env.PATH;
  else process.env.PATH = originalPath;
  restoreEnv("WSL_DISTRO_NAME", originalWslDistro);
  restoreEnv("WSL_INTEROP", originalWslInterop);
  if (tempDir) rmSync(tempDir, { recursive: true, force: true });
  tempDir = undefined;
  probed.length = 0;
});

describe.skipIf(process.platform === "win32")("findCommandPath on WSL", () => {
  it("skips Windows drive mounts on PATH when WSL_DISTRO_NAME is set", async () => {
    const command = installFixture();
    mockLinuxWsl({ WSL_DISTRO_NAME: "Ubuntu" });
    process.env.PATH = `/mnt/c/Windows/System32${delimiter}${tempDir}`;

    await expect(findCommandPath(command)).resolves.toBe(
      join(tempDir!, command),
    );
    expect(probed.some((file) => file.startsWith("/mnt/c"))).toBe(false);
  });

  it("skips Windows drive mounts on PATH when WSL_INTEROP is set", async () => {
    const command = installFixture();
    mockLinuxWsl({ WSL_INTEROP: "/run/WSL/1_interop" });
    process.env.PATH = `/mnt/c${delimiter}${tempDir}`;

    await expect(findCommandPath(command)).resolves.toBe(
      join(tempDir!, command),
    );
    expect(probed.some((file) => file === `/mnt/c/${command}`)).toBe(false);
  });

  it("still probes an explicit path that contains a separator", async () => {
    const command = installFixture();
    mockLinuxWsl({ WSL_DISTRO_NAME: "Ubuntu" });
    const explicit = `/mnt/c/Windows/${command}`;

    await expect(findCommandPath(explicit)).resolves.toBeUndefined();
    expect(probed).toContain(explicit);
    await expect(findCommandPath(join(tempDir!, command))).resolves.toBe(
      join(tempDir!, command),
    );
  });

  it("still searches other mounts such as /mnt/data", async () => {
    const command = installFixture();
    mockLinuxWsl({ WSL_DISTRO_NAME: "Ubuntu" });
    process.env.PATH = `/mnt/data${delimiter}${tempDir}`;

    await expect(findCommandPath(command)).resolves.toBe(
      join(tempDir!, command),
    );
    expect(probed).toContain(`/mnt/data/${command}`);
  });

  it("still searches /mnt/c on Linux outside WSL", async () => {
    const command = installFixture();
    vi.spyOn(process, "platform", "get").mockReturnValue("linux");
    delete process.env.WSL_DISTRO_NAME;
    delete process.env.WSL_INTEROP;
    process.env.PATH = `/mnt/c/Windows${delimiter}${tempDir}`;

    await expect(findCommandPath(command)).resolves.toBe(
      join(tempDir!, command),
    );
    expect(probed).toContain(`/mnt/c/Windows/${command}`);
  });

  it("still searches /mnt/c on platforms other than Linux", async () => {
    const command = installFixture();
    vi.spyOn(process, "platform", "get").mockReturnValue("darwin");
    process.env.WSL_DISTRO_NAME = "Ubuntu";
    process.env.WSL_INTEROP = "/run/WSL/1_interop";
    process.env.PATH = `/mnt/c/Windows${delimiter}${tempDir}`;

    await expect(findCommandPath(command)).resolves.toBe(
      join(tempDir!, command),
    );
    expect(probed).toContain(`/mnt/c/Windows/${command}`);
  });
});

function installFixture(): string {
  tempDir = mkdtempSync(join(tmpdir(), "quota-axi-wsl-path-"));
  const command = "quota-axi-wsl-fixture";
  const file = join(tempDir, command);
  writeFileSync(file, "#!/bin/sh\nexit 0\n");
  chmodSync(file, 0o700);
  return command;
}

function mockLinuxWsl(env: {
  WSL_DISTRO_NAME?: string;
  WSL_INTEROP?: string;
}): void {
  vi.spyOn(process, "platform", "get").mockReturnValue("linux");
  delete process.env.WSL_DISTRO_NAME;
  delete process.env.WSL_INTEROP;
  if (env.WSL_DISTRO_NAME) process.env.WSL_DISTRO_NAME = env.WSL_DISTRO_NAME;
  if (env.WSL_INTEROP) process.env.WSL_INTEROP = env.WSL_INTEROP;
}

function restoreEnv(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
