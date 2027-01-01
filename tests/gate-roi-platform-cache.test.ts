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
import {
  ROI_NO_AUTO_REFRESH_ENV,
  buildRows,
  main as roiMain,
  resolvePlatformTiming,
} from "../scripts/gates/gate-roi.mjs";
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
      env: { ...process.env, [ROI_NO_AUTO_REFRESH_ENV]: "1", ...extraEnv },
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
      const env = {
        [PLATFORM_HEAVY_TIMING_ENV]: missing,
        [ROI_NO_AUTO_REFRESH_ENV]: "1",
      };
      const text = runCli([], env);
      expect(text.code).toBe(0);
      expect(text.output).toContain("平台重档样本缺失");
      expect(text.output).toContain("pnpm gates:roi:refresh");
      const flagOnly = runCli(["--no-auto-refresh"], {
        [PLATFORM_HEAVY_TIMING_ENV]: missing,
      });
      expect(flagOnly.code).toBe(0);
      expect(flagOnly.output).toContain("平台重档样本缺失");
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

  it("缺缓存自动刷新：刷新成功后备缓存读入，样本进入表且日志不污染 stdout", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gate-roi-auto-refresh-"));
    try {
      const step = firstHookStep();
      const cache = path.join(dir, "comfy-platform-heavy-timing.json");
      const env = { [PLATFORM_HEAVY_TIMING_ENV]: cache };
      const logs: Array<string> = [];
      const stdout: Array<string> = [];
      let calls = 0;
      const code = await roiMain(["--json"], {
        env,
        log: (line) => logs.push(line),
        writeOut: (text) => stdout.push(text),
        refreshHeavyTiming: (opts) => {
          calls += 1;
          const options = opts ?? {};
          expect(options.root).toBe(ROOT);
          options.log?.("refresh-progress");
          writeFileSync(cache, JSON.stringify({ ms: [{ label: step.label, ms: 1234 }] }), "utf8");
          return Promise.resolve({ code: 0, outFile: cache });
        },
      });
      expect(code).toBe(0);
      expect(calls).toBe(1);
      expect(logs).toContain("refresh-progress");
      const output = stdout.join("");
      expect(output).not.toContain("refresh-progress");
      const shape = parseRoiJson(output);
      expect(shape.sources["platform"]).toBe(1);
      const row = shape.rows.find((r) => r["label"] === step.label);
      expect(row?.["timing"]).toBe("measured");
      expect(Number(row?.["samples"] ?? 0)).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("自动刷新失败：保留缺样本与刷新提示，不伪造 0ms 样本", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gate-roi-auto-fail-"));
    try {
      const missing = path.join(dir, "comfy-platform-heavy-timing.json");
      const env = { [PLATFORM_HEAVY_TIMING_ENV]: missing };
      const logs: Array<string> = [];
      const stdout: Array<string> = [];
      let calls = 0;
      const refresh = (opts?: { log?: (line: string) => void }) => {
        calls += 1;
        opts?.log?.("缺 GitHub 令牌（GITHUB_MIRROR_TOKEN / GITHUB_TOKEN，或先 gh auth login）");
        return Promise.resolve({ code: 2 });
      };
      const human = await roiMain([], {
        env,
        log: (line) => logs.push(line),
        writeOut: (text) => stdout.push(text),
        refreshHeavyTiming: refresh,
      });
      expect(human).toBe(0);
      expect(calls).toBe(1);
      const humanText = stdout.join("");
      expect(humanText).toContain("平台重档样本缺失");
      expect(humanText).toContain("pnpm gates:roi:refresh");
      expect(humanText).toContain("平台样本自动刷新没成功");
      expect(humanText).toContain("缺 GitHub 令牌");
      expect(logs.some((line) => line.includes("缺 GitHub 令牌"))).toBe(true);

      const jsonStdout: Array<string> = [];
      const json = await roiMain(["--json"], {
        env,
        log: () => undefined,
        writeOut: (text) => jsonStdout.push(text),
        refreshHeavyTiming: refresh,
      });
      expect(json).toBe(0);
      expect(calls).toBe(2);
      const shape = parseRoiJson(jsonStdout.join(""));
      expect(shape.sources["platform"]).toBe(0);
      expect(shape.rows.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("已有缓存、显式 --heavy-json 或关闭自动刷新时不调用 refresh", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gate-roi-no-auto-"));
    try {
      const step = firstHookStep();
      const cached = path.join(dir, "cached.json");
      writeFileSync(cached, JSON.stringify({ ms: [{ label: step.label, ms: 4321 }] }), "utf8");
      const noCall = () => {
        throw new Error("不该触发自动刷新");
      };
      const loaded = await resolvePlatformTiming({
        repoRoot: ROOT,
        env: { [PLATFORM_HEAVY_TIMING_ENV]: cached },
        refresh: noCall,
      });
      expect(loaded.source.status).toBe("loaded");
      expect(loaded.source.samples.get(step.label)).toEqual([4321]);
      expect(loaded.autoRefreshAttempted).toBe(false);

      const explicit = await resolvePlatformTiming({
        repoRoot: ROOT,
        explicitPath: path.join(dir, "missing-explicit.json"),
        env: { [PLATFORM_HEAVY_TIMING_ENV]: path.join(dir, "missing-default.json") },
        refresh: noCall,
      });
      expect(explicit.source.status).toBe("missing");
      expect(explicit.source.explicit).toBe(true);
      expect(explicit.autoRefreshAttempted).toBe(false);
      expect(explicit.source.error).toContain("读不到");

      const flagOff = await resolvePlatformTiming({
        repoRoot: ROOT,
        env: { [PLATFORM_HEAVY_TIMING_ENV]: path.join(dir, "missing-flag.json") },
        autoRefresh: false,
        refresh: noCall,
      });
      expect(flagOff.autoRefreshAttempted).toBe(false);

      const envOff = await resolvePlatformTiming({
        repoRoot: ROOT,
        env: {
          [PLATFORM_HEAVY_TIMING_ENV]: path.join(dir, "missing-env.json"),
          [ROI_NO_AUTO_REFRESH_ENV]: "1",
        },
        refresh: noCall,
      });
      expect(envOff.autoRefreshAttempted).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
