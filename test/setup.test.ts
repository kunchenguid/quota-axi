import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pathWithoutOmpExecutables } from "./setup.js";

let directories: string[] = [];

afterEach(() => {
  for (const directory of directories) {
    rmSync(directory, { recursive: true, force: true });
  }
  directories = [];
});

describe("test PATH isolation", () => {
  it("removes every Windows command-discovery name for omp", () => {
    const names = ["omp", "omp.com", "omp.exe", "omp.bat", "omp.cmd"];
    const paths = names.map((name) => {
      const directory = mkdtempSync(join(tmpdir(), "quota-axi-omp-path-"));
      directories.push(directory);
      writeFileSync(join(directory, name), "stub");
      return directory;
    });

    expect(pathWithoutOmpExecutables(paths.join(delimiter), "win32")).toBe("");
  });
});
