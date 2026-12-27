/**
 * 执行器宿主稳定性出勤读数（三态退码）：离线快照与本地日志/任务库两条路径
 * 都要按「连续 N 天每天都有运行时宿主启动」给结论；缺日志 / 少覆盖 / 库不可读
 * 一律退 2（未校验不算绿）。
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord } from "~/lib/is-record";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "gates", "check-executor-host-stability.mjs");

const tmpDirs: Array<string> = [];
function mkTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "host-stability-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function localDateKey(date: Date): string {
  const p2 = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p2(date.getMonth() + 1)}-${p2(date.getDate())}`;
}

function shiftDayKey(dateKey: string, delta: number): string {
  const parts = dateKey.split("-").map(Number);
  const y = parts[0] ?? 0;
  const m = parts[1] ?? 1;
  const d = parts[2] ?? 1;
  return localDateKey(new Date(y, m - 1, d + delta, 12));
}

const NOW = new Date(2026, 11, 25, 12, 0, 0);

function runArgs(args: Array<string>) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8", timeout: 20_000 });
}

function headlineOf(value: unknown): string {
  if (!isRecord(value) || typeof value["headline"] !== "string") {
    throw new Error("输出缺 headline");
  }
  return value["headline"];
}

function snapshotFile(snapshot: unknown): string {
  const dir = mkTmp();
  const file = path.join(dir, "snapshot.json");
  fs.writeFileSync(file, JSON.stringify(snapshot), "utf8");
  return file;
}

describe("check-executor-host-stability：离线快照", () => {
  const dates = [shiftDayKey("2026-12-25", -2), shiftDayKey("2026-12-25", -1), "2026-12-25"];
  function day(date: string, boots: number, succeeded = 1) {
    return {
      date,
      boots,
      shutdowns: boots,
      bootFailures: 0,
      tasks: { succeeded, failed: 0, cancelled: 0, timeout: 0 },
    };
  }

  it("连续 3 天都有运行时启动 → 退 0，并念出启动与任务收口读数", () => {
    const file = snapshotFile({
      coverageStart: dates[0],
      days: dates.map((d) => day(d, 1)),
      pending: 0,
    });
    const res = runArgs(["--from", file, "--now", NOW.toISOString(), "--json"]);
    expect(res.status, res.stderr).toBe(0);
    const json: unknown = JSON.parse(res.stdout);
    expect(json).toMatchObject({ code: 0, verdict: "present" });
    expect(headlineOf(json)).toContain("收口 成功3");
  });

  it("窗口内缺一天启动 → 退 1（缺勤）并点名哪天", () => {
    const file = snapshotFile({
      coverageStart: dates[0],
      days: [day(dates[0]!, 1), day(dates[1]!, 0), day(dates[2]!, 1)],
      pending: 0,
    });
    const res = runArgs(["--from", file, "--now", NOW.toISOString(), "--json"]);
    expect(res.status).toBe(1);
    const json: unknown = JSON.parse(res.stdout);
    expect(json).toMatchObject({ code: 1, verdict: "absent" });
    expect(headlineOf(json)).toContain(dates[1]);
  });

  it("日志没盖满窗口 / 缺少某天读数 → 退 2（未校验不算绿）", () => {
    const notCovered = snapshotFile({
      coverageStart: dates[2],
      days: dates.map((d) => day(d, 1)),
      pending: 0,
    });
    const res1 = runArgs(["--from", notCovered, "--now", NOW.toISOString(), "--json"]);
    expect(res1.status).toBe(2);
    expect(res1.stdout).toContain("未校验");

    const missingDay = snapshotFile({
      coverageStart: dates[0],
      days: [day(dates[0]!, 1), day(dates[2]!, 1)],
    });
    const res2 = runArgs(["--from", missingDay, "--now", NOW.toISOString(), "--json"]);
    expect(res2.status).toBe(2);
    expect(res2.stdout).toContain("缺少");
  });
});

describe("check-executor-host-stability：本地日志 + 任务库", () => {
  it("扫 log/**/executor-host.log 与 db.sqlite：3 天 boot + host 片任务收口 → 退 0", () => {
    const root = mkTmp();
    const logDir = path.join(root, "log", "current", "services");
    fs.mkdirSync(logDir, { recursive: true });
    const lines = [2, 1, 0].map((offset) => {
      const date = shiftDayKey("2026-12-25", -offset);
      return `[${date} 09:00:00.000] [INFO] [executor-host] boot pid=${1000 + offset} bootId=b${offset} node=v26 platform=win32 mode=runtime\n`;
    });
    fs.writeFileSync(path.join(logDir, "executor-host.log"), lines.join(""), "utf8");
    const db = new DatabaseSync(path.join(root, "db.sqlite"));
    db.exec(
      "CREATE TABLE task (id TEXT PRIMARY KEY, claimedBy TEXT, status TEXT, finishedAt TEXT)",
    );
    db.prepare("INSERT INTO task VALUES ('t1', 'host', 'SUCCEEDED', ?)").run(
      new Date(2026, 11, 25, 10, 0, 0).toISOString(),
    );
    db.prepare("INSERT INTO task VALUES ('t2', 'inline', 'SUCCEEDED', ?)").run(
      new Date(2026, 11, 25, 10, 0, 0).toISOString(),
    );
    db.close();

    const res = runArgs(["--root", root, "--now", NOW.toISOString(), "--days", "3", "--json"]);
    expect(res.status, res.stderr + res.stdout).toBe(0);
    const json: unknown = JSON.parse(res.stdout);
    expect(json).toMatchObject({
      code: 0,
      verdict: "present",
      totals: { boots: 3, succeeded: 1 },
    });
  });

  it("没有宿主日志 → 退 2（未校验），不把「没量到」念成缺勤", () => {
    const root = mkTmp();
    const res = runArgs(["--root", root, "--now", NOW.toISOString(), "--json"]);
    expect(res.status).toBe(2);
    expect(res.stdout).toContain("找不到运行时宿主日志");
  });
});
