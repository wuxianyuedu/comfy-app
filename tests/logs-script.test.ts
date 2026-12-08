/**
 * `pnpm logs` 的分区读取回归（ISSUE #6337）。
 *
 * 现场：`log/current` 下没有 `dev` 分区时，`latestLog()` 直接 `readdirSync` 抛 ENOENT，
 * 默认那一跑（遍历全部分区）必挂。这里钉住两条：缺目录 / 空目录按「没有日志」处理，
 * 以及正常取 mtime 最新的一份。
 */
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { latestLog } from "../scripts/devtools/logs.mjs";

let ROOT = "";

beforeAll(() => {
  ROOT = mkdtempSync(join(tmpdir(), "comfy-logs-"));
  mkdirSync(join(ROOT, "launcher"), { recursive: true });
  mkdirSync(join(ROOT, "shell"), { recursive: true });
  mkdirSync(join(ROOT, "launcher", "nested"), { recursive: true });
  const old = join(ROOT, "launcher", "old.log");
  const fresh = join(ROOT, "launcher", "fresh.log");
  const future = join(ROOT, "launcher", "future.log");
  writeFileSync(old, "old\n");
  writeFileSync(fresh, "fresh\n");
  writeFileSync(future, "future\n");
  utimesSync(old, new Date(1000), new Date(1000));
  utimesSync(fresh, new Date(2000), new Date(2000));
  utimesSync(future, new Date(6000), new Date(6000));
});

afterAll(() => {
  rmSync(ROOT, { force: true, recursive: true });
});

describe("latestLog：缺分区目录不再抛 ENOENT", () => {
  it("分区目录不存在 ⇒ null（#6337 的现场）", () => {
    expect(latestLog("dev", 5000, ROOT)).toBeNull();
  });

  it("空目录 ⇒ null", () => {
    expect(latestLog("shell", 5000, ROOT)).toBeNull();
  });

  it("取 mtime 最新的一份；忽略子目录与晚于 now 的文件", () => {
    expect(latestLog("launcher", 5000, ROOT)).toBe(join(ROOT, "launcher", "fresh.log"));
  });
});
