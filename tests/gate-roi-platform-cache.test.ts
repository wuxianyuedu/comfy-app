/**
 * `pnpm gates:roi` 平台重档样本的默认缓存契约：缺缓存给刷新出口、有缓存与
 * `--heavy-json` 读数一致，且缺样本不折成 0ms。
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { readHookSteps } from "../scripts/base-check/hook-steps.mjs";
import { buildRows } from "../scripts/gates/gate-roi.mjs";
import {
  PLATFORM_HEAVY_TIMING_ENV,
  loadPlatformTiming,
} from "../scripts/gates/heavy-timing-cache.mjs";
import { mergeSamples, samplesToTimings } from "../scripts/gates/precommit-timing-parts.mjs";

const ROOT = process.cwd();
const SCRIPT = path.join(ROOT, "scripts", "gates", "gate-roi.mjs");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function firstHookStep(): { argv: Array<string>; label: string } {
  const step = readHookSteps()[0];
  if (!step || typeof step.label !== "string" || step.label === "") {
    throw new Error("读不到 .githooks/pre-commit 的步骤行");
  }
  return { argv: step.argv, label: step.label };
}

function parseRoiJson(output: string): {
  rows: Array<Record<string, unknown>>;
  sources: Record<string, unknown>;
} {
  const parsed: unknown = JSON.parse(output);
  const root = isRecord(parsed) ? parsed : {};
  return {
    rows: Array.isArray(root["rows"]) ? root["rows"].filter(isRecord) : [],
    sources: isRecord(root["sources"]) ? root["sources"] : {},
  };
}

/** 起一次 CLI；失败形状用运行时守卫取字段，不走 `as` 断言。 */
function runCli(
  args: Array<string>,
  extraEnv: Record<string, string | undefined> = {},
): { code: number; output: string } {
  try {
    const output = execFileSync(process.execPath, [SCRIPT, ...args], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, ...extraEnv },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
      maxBuffer: 16 * 1024 * 1024,
    });
    return { code: 0, output };
  } catch (error) {
    const e: { status?: unknown; stderr?: unknown; stdout?: unknown } =
      typeof error === "object" && error !== null ? error : {};
    return {
      code: typeof e.status === "number" ? e.status : 1,
      output: `${typeof e.stdout === "string" ? e.stdout : ""}${
        typeof e.stderr === "string" ? e.stderr : ""
      }`,
    };
  }
}

describe("gates:roi —— 平台重档样本默认缓存与 --heavy-json", () => {
  it("缺缓存：平台来源 0、耗时列全为 null（不折成 0），输出给刷新命令与路径提示", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gate-roi-cache-miss-"));
    try {
      const missing = path.join(dir, "comfy-platform-heavy-timing.json");
      const env = { [PLATFORM_HEAVY_TIMING_ENV]: missing };
      const text = runCli([], env);
      expect(text.code).toBe(0);
      expect(text.output).toContain("平台重档样本缺失");
      expect(text.output).toContain("pnpm gates:roi:refresh");
      const json = runCli(["--json"], env);
      const shape = parseRoiJson(json.output);
      expect(shape.sources["platform"]).toBe(0);
      expect(shape.rows.length).toBeGreaterThan(0);
      /* 缺缓存不折成 0ms：单看平台那一份（不掺本机 pre-commit / premerge 账本）
       * 装配出来的行必须是「未测量」，不是 0。 */
      const loaded = loadPlatformTiming({ repoRoot: ROOT, env });
      expect(loaded.status).toBe("missing");
      expect(loaded.samples.size).toBe(0);
      expect(loaded.error).toBeNull();
      const step = firstHookStep();
      const rows = buildRows({
        steps: [{ label: step.label, argv: step.argv }],
        d0: new Set(),
        timings: samplesToTimings(mergeSamples(new Map(), new Map(), loaded.samples)),
        tests: new Map(),
        fragments: new Map(),
        churn: new Map(),
        timingSources: { precommit: 0, premerge: 0, platform: loaded.samples.size },
      });
      expect(rows[0]?.["ms"]).toBeNull();
      expect(rows[0]?.["samples"]).toBe(0);
      expect(rows[0]?.["timing"]).toBe("unmeasured");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("有缓存文件：默认读取与 --heavy-json 结果一致且样本进入表", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gate-roi-cache-hit-"));
    try {
      const step = firstHookStep();
      const cached = path.join(dir, "comfy-platform-heavy-timing.json");
      writeFileSync(cached, JSON.stringify({ ms: [{ label: step.label, ms: 1234 }] }), "utf8");
      const viaCache = runCli(["--json"], { [PLATFORM_HEAVY_TIMING_ENV]: cached });
      const viaFlag = runCli(["--json", "--heavy-json", cached], {
        [PLATFORM_HEAVY_TIMING_ENV]: path.join(dir, "missing.json"),
      });
      const a = parseRoiJson(viaCache.output);
      const b = parseRoiJson(viaFlag.output);
      expect(viaCache.code).toBe(0);
      expect(viaFlag.code).toBe(0);
      expect(a.sources["platform"]).toBe(1);
      expect(b.sources["platform"]).toBe(a.sources["platform"]);
      const project = (rows: Array<Record<string, unknown>>) =>
        rows.map((r) => [r["label"], r["ms"], r["samples"], r["timing"]]);
      expect(project(a.rows)).toEqual(project(b.rows));
      const row = a.rows.find((r) => r["label"] === step.label);
      expect(row?.["timing"]).toBe("measured");
      expect(Number(row?.["samples"] ?? 0)).toBeGreaterThanOrEqual(1);
      const loaded = loadPlatformTiming({
        repoRoot: ROOT,
        env: { [PLATFORM_HEAVY_TIMING_ENV]: cached },
      });
      expect(loaded.status).toBe("loaded");
      expect(loaded.samples.get(step.label)).toEqual([1234]);
      const timings = samplesToTimings(mergeSamples(new Map(), new Map(), loaded.samples));
      expect(timings.get(step.label)).toEqual({ medianMs: 1234, samples: 1 });
      const rows = buildRows({
        steps: [{ label: step.label, argv: step.argv }],
        d0: new Set(),
        timings,
        tests: new Map(),
        fragments: new Map(),
        churn: new Map(),
        timingSources: { precommit: 0, premerge: 0, platform: loaded.samples.size },
      });
      expect(rows[0]?.["ms"]).toBe(1234);
      expect(rows[0]?.["samples"]).toBe(1);
      expect(rows[0]?.["timing"]).toBe("measured");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
