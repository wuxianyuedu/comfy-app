/**
 * 在飞 comfy-cli 子进程的跨进程账本（`cli-procs-ledger.ts`）。
 *
 * 它存在的理由只有一个：宿主崩溃后它那几个子进程已经不在它下面（POSIX 被 init 收养），
 * 「按旧宿主 pid 整树回收」抓不到，只有这份账还认得出它们。因此这里判的也是那条线上
 * 最要紧的三件：**只有监督者拉起的那份宿主才记账**（别把仓库的 `log/` 写脏）、
 * **记 / 摘是幂等的**、**脏数据读成空账而不是抛**（监督者读到抛会卡住重启）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { isRecord, isUnknownArray } from "~/lib/is-record";

/* 账本按 env 开关记账（`COMFYAPP_HOST_CLI_PROCS` 在不在），所以每条用例自己设一份
 * 临时路径，收尾清掉 —— 不碰仓库的 `log/`。路径变量先声明（下面的 readLedger 用）。 */
let ledgerFile = "";

/** 读回账本并按形状收窄（`JSON.parse` 给的是 any，直接断言会被 `no-unsafe-type-assertion` 拦）。 */
function readLedger(): Array<{ pid: number; taskId: string }> {
  const parsed: unknown = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
  if (!isUnknownArray(parsed)) {
    throw new Error("账本不是数组");
  }
  return parsed.map((row) => {
    if (!isRecord(row) || typeof row["pid"] !== "number" || typeof row["taskId"] !== "string") {
      throw new Error("账本某一行形状不对");
    }
    return { pid: row["pid"], taskId: row["taskId"] };
  });
}

const tmpDirs: Array<string> = [];

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-procs-ledger-"));
  tmpDirs.push(dir);
  ledgerFile = path.join(dir, "nested", "executor-host-cli-procs.json");
  process.env["COMFYAPP_HOST_CLI_PROCS"] = ledgerFile;
});

afterEach(() => {
  delete process.env["COMFYAPP_HOST_CLI_PROCS"];
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

const mod = await import("./cli-procs-ledger");

describe("cli-procs-ledger —— 跨进程在飞账本", () => {
  it("记一条：落盘、可回读，目录不存在时自己建", () => {
    mod.recordCliProc({ pid: 4242, taskId: "t-1" });
    expect(fs.existsSync(ledgerFile)).toBe(true);
    expect(readLedger()).toEqual([{ pid: 4242, taskId: "t-1" }]);
  });

  it("同一 taskId 再记：覆盖而不是堆两条（重跑同一个任务不会把旧 pid 留在账上）", () => {
    mod.recordCliProc({ pid: 4242, taskId: "t-1" });
    mod.recordCliProc({ pid: 5555, taskId: "t-1" });
    expect(readLedger()).toEqual([{ pid: 5555, taskId: "t-1" }]);
  });

  it("摘账：按 taskId 或 pid 任一条命中即摘掉，其余原样保留", () => {
    mod.recordCliProc({ pid: 111, taskId: "t-1" });
    mod.recordCliProc({ pid: 222, taskId: "t-2" });
    mod.forgetCliProc({ pid: 111, taskId: "t-1" });
    expect(readLedger()).toEqual([{ pid: 222, taskId: "t-2" }]);
  });

  it("清账：整份置空（宿主正常收尾 / 监督者收过之后不该留下待回收的 pid）", () => {
    mod.recordCliProc({ pid: 333, taskId: "t-3" });
    mod.clearCliProcsLedger();
    expect(readLedger()).toEqual([]);
  });

  it("没开账本（`COMFYAPP_HOST_CLI_PROCS` 不在）→ 一个字节都不写", () => {
    delete process.env["COMFYAPP_HOST_CLI_PROCS"];
    mod.recordCliProc({ pid: 444, taskId: "t-4" });
    expect(fs.existsSync(ledgerFile)).toBe(false);
  });

  it("账本文件是脏的（半份 JSON / 不是数组 / 字段形状不对）→ 读成空账，不抛", () => {
    fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
    for (const body of ["{半份", "{}", "[null]", '[{"pid":"x","taskId":"t"}]', "[]"]) {
      fs.writeFileSync(ledgerFile, body, "utf8");
      expect(() => {
        mod.recordCliProc({ pid: 555, taskId: "t-5" });
      }, body).not.toThrow();
      /* 脏读按空账处理 ⇒ 写回之后账上只有本次那一条（旧的脏数据不会把回收带歪） */
      expect(readLedger()).toEqual([{ pid: 555, taskId: "t-5" }]);
    }
  });
});
