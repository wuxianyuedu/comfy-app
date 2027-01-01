/* sequential-await: 清扫用例按建立 → 断言 → 清理的顺序推进，逐次等待保持可读 */
/**
 * `pnpm temp:sweep`（`scripts/devtools/temp-sweep.mjs`）用例：本仓临时前缀的
 * 巡检 / 清扫契约。全部在真 `%TEMP%` 上量（扫描面就是那里），夹具目录用
 * `utimesSync` 做旧、用例结束连目录一起删；「清掉的是谁的目录」由夹具名里的
 * `sweep-test` 标记保证，不碰同机其它检出的残留。
 */
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import {
  SWEEP_PREFIXES,
  cleanTempSweepCandidates,
  scanTempSweepCandidates,
} from "../scripts/devtools/temp-sweep.mjs";

/** 本文件造出来的夹具目录；用例失败也一律收尾。 */
const dirs: Array<string> = [];

afterAll(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** 造一个「三天前」的夹具目录（够老，任何默认阈值都命中）。 */
function makeOldDir(name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), name));
  writeFileSync(path.join(dir, "payload.bin"), "x".repeat(2048));
  const old = new Date(Date.now() - 72 * 3_600_000);
  utimesSync(dir, old, old);
  dirs.push(dir);
  return dir;
}

/** 造一个「刚刚」的夹具目录（新鲜且小，默认阈值不该命中）。 */
function makeFreshDir(name: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), name));
  writeFileSync(path.join(dir, "payload.bin"), "x");
  dirs.push(dir);
  return dir;
}

describe("temp:sweep（本仓临时前缀巡检 / 清扫）", () => {
  it("前缀登记面盖住三族已知残留（合并态快照 / ast-gates 探针 / precommit 日志）", () => {
    expect(SWEEP_PREFIXES).toContain("comfy-ship-merge-state-");
    expect(SWEEP_PREFIXES).toContain("ast-gates-probe-");
    expect(SWEEP_PREFIXES).toContain("comfy-precommit.");
  });

  it("扫描：过龄目录与过龄文件命中，新鲜小目录不命中", () => {
    const oldDir = makeOldDir("comfy-ship-merge-state-sweep-test-");
    const oldFile = path.join(os.tmpdir(), `comfy-precommit.sweep-test-${String(process.pid)}.log`);
    writeFileSync(oldFile, "hook log");
    const oldStamp = new Date(Date.now() - 72 * 3_600_000);
    utimesSync(oldFile, oldStamp, oldStamp);
    const fresh = makeFreshDir("ast-gates-probe-sweep-test-");
    try {
      const matched = scanTempSweepCandidates({ olderHours: 24, minSizeMb: 10 }).filter((item) =>
        item.path.includes("sweep-test"),
      );
      const paths = matched.map((item) => item.path);
      expect(paths, JSON.stringify(matched)).toContain(oldDir);
      expect(paths).toContain(oldFile);
      expect(paths, "新鲜且小的目录不该被点名").not.toContain(fresh);
      expect(matched.find((item) => item.path === oldFile)?.kind).toBe("file");
    } finally {
      rmSync(oldFile, { force: true });
    }
  }, 120_000);

  it("--clean：命中的目录走 chmod 重试删干净", () => {
    const oldDir = makeOldDir("comfy-ship-merge-state-sweep-test-");
    const gone = makeOldDir("ast-gates-probe-sweep-test-");
    const { removed, failed } = cleanTempSweepCandidates([
      { path: oldDir, kind: "dir" },
      { path: gone, kind: "dir" },
    ]);
    expect(removed).toBe(2);
    expect(failed).toBe(0);
    expect(existsSync(oldDir)).toBe(false);
    expect(existsSync(gone)).toBe(false);
    for (const dir of [oldDir, gone]) {
      const at = dirs.indexOf(dir);
      if (at !== -1) {
        dirs.splice(at, 1);
      }
    }
  });
});
