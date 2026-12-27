/**
 * 产物检查对 playwright-core/browsers.json 的反向判据：顶层与 Turbopack 合成落点都认，
 * 两层产物（standalone / static）缺件都必须被拦住。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { writePlaywrightBrowsersJson } from "./helpers/playwright-core-fixture";

const require = createRequire(import.meta.url);

type Checker = {
  checkDir: (dir: string, label: string) => boolean;
  hasPlaywrightBrowsersJson: (dir: string) => boolean;
  REQUIRED_HOST_FILES: Array<string>;
  REQUIRED_PAYLOAD_FILES: Array<string>;
  RUNTIME_DIR: string;
};

function isChecker(value: unknown): value is Checker {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "checkDir" in value &&
    typeof value.checkDir === "function" &&
    "hasPlaywrightBrowsersJson" in value &&
    typeof value.hasPlaywrightBrowsersJson === "function" &&
    "REQUIRED_HOST_FILES" in value &&
    Array.isArray(value.REQUIRED_HOST_FILES) &&
    "REQUIRED_PAYLOAD_FILES" in value &&
    Array.isArray(value.REQUIRED_PAYLOAD_FILES) &&
    "RUNTIME_DIR" in value &&
    typeof value.RUNTIME_DIR === "string"
  );
}

const loaded: unknown = require("../scripts/gates/check-standalone-contents.cjs");
if (!isChecker(loaded)) {
  throw new Error("check-standalone-contents 导出形状变了，请更新测试守卫");
}
const checker = loaded;

function makeProduct(dir: string): void {
  writeFileSync(join(dir, "server.js"), "// entry");
  for (const rel of [...checker.REQUIRED_HOST_FILES, ...checker.REQUIRED_PAYLOAD_FILES]) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, "// host");
  }
  for (const name of ["app-route-turbo", "app-page-turbo", "pages-turbo"]) {
    const abs = join(dir, checker.RUNTIME_DIR, `${name}.runtime.prod.js`);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, "runtime");
  }
  writePlaywrightBrowsersJson(dir);
}

describe("playwright-core 元数据缺件判据", () => {
  it("缺 playwright-core/browsers.json 会被产物检查拦住（两种落点都认）", () => {
    const dir = mkdtempSync(join(tmpdir(), "comfyapp-playwright-meta-"));
    const lines: Array<string> = [];
    const errSpy = vi.spyOn(console, "error").mockImplementation((...args: Array<unknown>) => {
      lines.push(args.join(" "));
    });
    const logSpy = vi.spyOn(console, "log").mockImplementation((...args: Array<unknown>) => {
      lines.push(args.join(" "));
    });
    try {
      makeProduct(dir);
      const topJson = join(dir, "node_modules", "playwright-core", "browsers.json");
      expect(checker.hasPlaywrightBrowsersJson(dir)).toBe(true);
      expect(checker.checkDir(dir, "static")).toBe(false);

      rmSync(topJson);
      expect(checker.hasPlaywrightBrowsersJson(dir)).toBe(false);
      expect(checker.checkDir(dir, "static")).toBe(true);
      expect(lines.join(" ")).toContain("缺 playwright-core/browsers.json");

      const syntheticJson = join(
        dir,
        ".next",
        "node_modules",
        "playwright-core-deadbeef",
        "browsers.json",
      );
      mkdirSync(dirname(syntheticJson), { recursive: true });
      writeFileSync(syntheticJson, "[]");
      expect(checker.hasPlaywrightBrowsersJson(dir)).toBe(true);
      expect(checker.checkDir(dir, "static")).toBe(false);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
