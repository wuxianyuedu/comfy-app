import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  playwrightCoreDirs,
  restorePlaywrightBrowsersJson,
} from "../scripts/build/playwright-core-assets.mjs";

let root = "";
beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), "playwright-core-assets-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function touch(file: string): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "[]");
}

describe("standalone 产物补齐 playwright-core/browsers.json", () => {
  it("顶层包、Turbopack 合成目录与 .pnpm 存储层三处都命中", () => {
    const artifactDir = path.join(root, "artifact");
    const top = path.join(artifactDir, "node_modules", "playwright-core");
    const synthetic = path.join(artifactDir, ".next", "node_modules", "playwright-core-deadbeef");
    const pnpm = path.join(
      artifactDir,
      "node_modules",
      ".pnpm",
      "playwright-core@1.64.1",
      "node_modules",
      "playwright-core",
    );
    for (const dir of [top, synthetic, pnpm]) {
      mkdirSync(dir, { recursive: true });
    }
    const source = path.join(root, "source-browsers.json");
    writeFileSync(source, '{"browsers":[]}');

    expect(new Set(playwrightCoreDirs(artifactDir))).toEqual(new Set([top, synthetic, pnpm]));

    const { copied } = restorePlaywrightBrowsersJson({
      artifactDir,
      sourceBrowsersJson: source,
    });
    expect(copied).toHaveLength(3);
    for (const dir of [top, synthetic, pnpm]) {
      const dest = path.join(dir, "browsers.json");
      expect(existsSync(dest)).toBe(true);
      expect(readFileSync(dest, "utf8")).toBe('{"browsers":[]}');
    }
  });

  it("重复执行幂等；产物根或来源不存在时不报错也不造目录", () => {
    const artifactDir = path.join(root, "artifact");
    const top = path.join(artifactDir, "node_modules", "playwright-core");
    mkdirSync(top, { recursive: true });
    const source = path.join(root, "source-browsers.json");
    writeFileSync(source, "[]");

    expect(
      restorePlaywrightBrowsersJson({ artifactDir, sourceBrowsersJson: source }).copied,
    ).toHaveLength(1);
    expect(
      restorePlaywrightBrowsersJson({ artifactDir, sourceBrowsersJson: source }).copied,
    ).toHaveLength(1);
    expect(
      restorePlaywrightBrowsersJson({
        artifactDir: path.join(root, "missing"),
        sourceBrowsersJson: source,
      }).copied,
    ).toEqual([]);
    expect(
      restorePlaywrightBrowsersJson({
        artifactDir,
        sourceBrowsersJson: path.join(root, "missing.json"),
      }).copied,
    ).toEqual([]);
  });
});
