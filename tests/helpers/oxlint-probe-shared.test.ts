/**
 * 三处 oxlint 探针共用同一份配置地基的自证（ISSUE #5442）：「确保目录存在」只写一次。
 * ① 行为面：`writeProbeConfig` 在父目录不存在时先建（冷装检出的 `.cache` 还没生成），
 *    `probeConfigPath` 始终把配置钉在仓库内的 `.cache` 下（jsPlugins 按配置目录解析）。
 * ② 文本面：三处探针文件都从共享件 import，不再各自定义 `CACHE_DIR` / `mkdirSync` /
 *    `writeFileSync(probePath` / `runProbe` —— 这些正是 #5434 冷装 ENOENT 要三处同改的那一批。
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CACHE_DIR, probeConfigPath, writeProbeConfig } from "./oxlint-probe";

const ROOT = path.resolve(import.meta.dirname, "../..");

const PROBE_FILES = [
  "tests/helpers/oxlint-probe.ts",
  "tests/oxlint-policy-rules.test.ts",
  "tests/oxlint-jsplugin-rules.test.ts",
];

let work = "";

beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), "oxlint-probe-shared-"));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe("共享探针地基", () => {
  it("probeConfigPath 把配置钉在仓库内 .cache 下，不落到仓外临时目录", () => {
    const config = probeConfigPath("sample.config.mjs");
    expect(config).toBe(path.join(CACHE_DIR, "sample.config.mjs"));
    expect(path.relative(ROOT, config).startsWith("..")).toBe(false);
  });

  it("writeProbeConfig 在父目录不存在时先建目录再写（冷装场景）", () => {
    const missing = path.join(work, "node_modules", ".cache");
    expect(existsSync(missing)).toBe(false);
    const config = path.join(missing, "probe.config.mjs");
    writeProbeConfig(config, "export default {};\n", missing);
    expect(existsSync(missing)).toBe(true);
    expect(readFileSync(config, "utf8")).toBe("export default {};\n");
  });

  it("地基自己持有唯一一份 CACHE_DIR 与 mkdirSync", () => {
    const helper = PROBE_FILES[0] ?? "";
    const src = readFileSync(path.join(ROOT, helper), "utf8");
    expect(src).toContain("export const CACHE_DIR");
    expect(src).toContain("mkdirSync(cacheDir");
  });

  it("两处探针都走共享件，写法不再各留一份", () => {
    for (const rel of PROBE_FILES.slice(1)) {
      const src = readFileSync(path.join(ROOT, rel), "utf8");
      expect(src, `${rel} 应从共享件 import`).toMatch(/from "\.\/helpers\/oxlint-probe"/);
      expect(src, `${rel} 不应自带 CACHE_DIR 定义`).not.toMatch(/const CACHE_DIR\s*=/);
      expect(src, `${rel} 不应自带 mkdirSync`).not.toContain("mkdirSync(");
      expect(src, `${rel} 不应自带 runProbe 实现`).not.toMatch(/function runProbe\(/);
    }
  });
});
