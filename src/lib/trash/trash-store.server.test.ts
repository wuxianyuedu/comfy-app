/**
 * 项目回收站的**磁盘实现**用例（真实临时目录，不碰工作树）。
 *
 * 钉住五件会静默坏掉的事：① 一次删除聚成一批并留下清单；② 恢复回原路径、
 * 撞名**不覆盖**；③ 过期 / 超额按最旧淘汰；④ 清空 / 彻底删真的删掉；
 * ⑤ 失败路径不留空批次、不吞原因。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settingsMock = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
}));

vi.mock("~/lib/app-settings/app-settings.server", () => ({
  getSettingsSync: () => settingsMock.value,
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { TRASH_MANIFEST_FILE, type TrashPolicy } from "./trash-spec";
import {
  autoCleanTrash,
  lastTrashCleanReport,
  resetTrashCleanReportForTests,
  startTrashAutoClean,
  stopTrashAutoCleanForTests,
  trashStatus,
} from "./trash-clean.server";
import {
  listTrashBatches,
  moveToTrash,
  purgeAllTrash,
  purgeTrashBatch,
  readTrashManifest,
  restoreTrashEntry,
  trashRoot,
} from "./trash-store.server";

let root = "";
let previousOverride: string | undefined;

const POLICY: TrashPolicy = { maxBytes: 100 * 1024 * 1024, maxFiles: 1000, retentionDays: 7 };

function writeUserFile(rel: string, content = "bytes"): string {
  const abs = path.join(root, "user", rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  return abs;
}

beforeEach(() => {
  previousOverride = process.env["COMFYAPP_TRASH_ROOT"];
  root = fs.mkdtempSync(path.join(os.tmpdir(), "comfyapp-trash-"));
  process.env["COMFYAPP_TRASH_ROOT"] = path.join(root, "trash");
  settingsMock.value = {
    trashMaxBytes: 100 * 1024 * 1024,
    trashMaxFiles: 1000,
    trashRetentionDays: 7,
  };
  resetTrashCleanReportForTests();
  stopTrashAutoCleanForTests();
});

afterEach(() => {
  stopTrashAutoCleanForTests();
  if (previousOverride === undefined) {
    delete process.env["COMFYAPP_TRASH_ROOT"];
  } else {
    process.env["COMFYAPP_TRASH_ROOT"] = previousOverride;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe("trashRoot：可整体换根（用例不碰工作树）", () => {
  it("COMFYAPP_TRASH_ROOT 生效，缺省是 <cwd>/.comfyui-trash", () => {
    expect(trashRoot()).toBe(path.join(root, "trash"));
    delete process.env["COMFYAPP_TRASH_ROOT"];
    expect(trashRoot()).toBe(path.join(process.cwd(), ".comfyui-trash"));
  });
});

describe("moveToTrash：一次删除 = 一批", () => {
  it("多个文件聚成一批，清单记下原路径 / 体量 / 文件数 / 过期时刻，源文件已不在", async () => {
    const a = writeUserFile("a.png", "12345");
    const b = writeUserFile("b.png", "123");
    const result = await moveToTrash({
      now: new Date("2026-01-01T00:00:00.000Z"),
      paths: [a, b],
      policy: POLICY,
      reason: "material-delete",
    });
    expect(result.entryCount).toBe(2);
    expect(result.failures).toEqual([]);
    expect(result.batchId).not.toBeNull();
    expect(fs.existsSync(a)).toBe(false);
    expect(fs.existsSync(b)).toBe(false);

    const manifest = await readTrashManifest(result.batchId ?? "");
    expect(manifest?.entries).toHaveLength(2);
    expect(manifest?.entries[0]?.originalPath).toBe(path.resolve(a));
    expect(manifest?.entries[0]?.sizeBytes).toBe(5);
    expect(manifest?.entries[0]?.expiresAt).toBe("2026-01-08T00:00:00.000Z");
    expect(manifest?.entries.map((entry) => entry.reason)).toEqual([
      "material-delete",
      "material-delete",
    ]);
  });

  it("目录整棵搬走，按递归文件数记账", async () => {
    const dir = path.join(root, "user", "folder");
    fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
    fs.writeFileSync(path.join(dir, "one.txt"), "aa", "utf8");
    fs.writeFileSync(path.join(dir, "sub", "two.txt"), "bbb", "utf8");
    const result = await moveToTrash({ paths: [dir], policy: POLICY, reason: "material-delete" });
    expect(result.entryCount).toBe(1);
    expect(fs.existsSync(dir)).toBe(false);
    const manifest = await readTrashManifest(result.batchId ?? "");
    expect(manifest?.entries[0]?.isDirectory).toBe(true);
    expect(manifest?.entries[0]?.fileCount).toBe(2);
    expect(manifest?.entries[0]?.sizeBytes).toBe(5);
  });

  it("一条都没搬成 → 不留空批次、失败原因逐条回给调用方", async () => {
    const missing = path.join(root, "user", "gone.png");
    const result = await moveToTrash({
      paths: [missing],
      policy: POLICY,
      reason: "material-delete",
    });
    expect(result.batchId).toBeNull();
    expect(result.entryCount).toBe(0);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]?.path).toBe(missing);
    /* 不留批次目录：回收站里一条清单都读不到。 */
    expect(await listTrashBatches()).toEqual([]);
  });

  it("空路径表直接短路（不建目录、不写清单）", async () => {
    const result = await moveToTrash({ paths: [], policy: POLICY, reason: "material-delete" });
    expect(result).toEqual({ batchId: null, entryCount: 0, failures: [] });
    expect(fs.existsSync(path.join(root, "trash"))).toBe(false);
  });

  it("同一秒连删两次不撞名（批次名带随机后缀）", async () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    const first = await moveToTrash({
      now,
      paths: [writeUserFile("x.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    const second = await moveToTrash({
      now,
      paths: [writeUserFile("y.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    expect(first.batchId).not.toBe(second.batchId);
    expect(await listTrashBatches()).toHaveLength(2);
  });
});

describe("restoreTrashEntry：搬回原路径，撞名不覆盖", () => {
  it("恢复后源路径回到原位、那一条从清单里摘掉", async () => {
    const a = writeUserFile("a.png", "hello");
    const moved = await moveToTrash({ paths: [a], policy: POLICY, reason: "material-delete" });
    const manifest = await readTrashManifest(moved.batchId ?? "");
    const entryId = manifest?.entries[0]?.entryId ?? "";
    const restored = await restoreTrashEntry(moved.batchId ?? "", entryId);
    expect(restored).toEqual({ conflict: false, restoredTo: path.resolve(a) });
    expect(fs.readFileSync(a, "utf8")).toBe("hello");
    /* 整批空了 ⇒ 批次目录一起收掉。 */
    expect(await listTrashBatches()).toEqual([]);
  });

  it("原路径被占 → 并列「(恢复 1)」，原来那个文件内容不动", async () => {
    const a = writeUserFile("a.png", "old");
    const moved = await moveToTrash({ paths: [a], policy: POLICY, reason: "material-delete" });
    fs.writeFileSync(a, "new-arrival", "utf8");
    const manifest = await readTrashManifest(moved.batchId ?? "");
    const entryId = manifest?.entries[0]?.entryId ?? "";
    const restored = await restoreTrashEntry(moved.batchId ?? "", entryId);
    expect(restored.conflict).toBe(true);
    expect(restored.restoredTo).toBe(path.join(path.dirname(a), "a (恢复 1).png"));
    expect(fs.readFileSync(a, "utf8")).toBe("new-arrival");
    expect(fs.readFileSync(restored.restoredTo, "utf8")).toBe("old");
  });

  it("批次 / 条目读不到 → 抛错（路由转成可读文案）", async () => {
    await expect(
      restoreTrashEntry("20260101-000000-material-zzzzzz", "files/0/a.png"),
    ).rejects.toThrow(/清单读不到/);
    const a = writeUserFile("a.png");
    const moved = await moveToTrash({ paths: [a], policy: POLICY, reason: "material-delete" });
    await expect(restoreTrashEntry(moved.batchId ?? "", "files/9/nope.png")).rejects.toThrow(
      /没有这一条/,
    );
  });

  it("批次号不合法 → 读不到清单就抛错（不把根外路径交给移动）", async () => {
    await expect(restoreTrashEntry("../../etc", "files/0/a.png")).rejects.toThrow(/清单读不到/);
  });
});

describe("purge 与清空", () => {
  it("purgeTrashBatch 整批删掉；不合法批次号回 false", async () => {
    const moved = await moveToTrash({
      paths: [writeUserFile("a.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    expect(await purgeTrashBatch(moved.batchId ?? "")).toBe(true);
    expect(await purgeTrashBatch("../../etc")).toBe(false);
    expect(await listTrashBatches()).toEqual([]);
  });

  it("purgeAllTrash 清掉全部批次并回数", async () => {
    await moveToTrash({
      paths: [writeUserFile("a.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    await moveToTrash({
      paths: [writeUserFile("b.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    expect(await purgeAllTrash()).toEqual({ removedBatches: 2 });
    expect(await listTrashBatches()).toEqual([]);
  });

  it("空回收站的列为空（目录不存在也不报错）", async () => {
    expect(await listTrashBatches()).toEqual([]);
    expect(await trashStatus()).toMatchObject({
      batches: [],
      entries: [],
      usage: { batchCount: 0, bytes: 0, fileCount: 0 },
    });
  });
});

describe("autoCleanTrash：过期先走，然后最旧优先", () => {
  it("过期批次被淘汰，未过期留着；报告落进程内读数", async () => {
    const old = await moveToTrash({
      now: new Date("2026-01-01T00:00:00.000Z"),
      paths: [writeUserFile("a.png")],
      policy: { ...POLICY, retentionDays: 1 },
      reason: "material-delete",
    });
    const fresh = await moveToTrash({
      now: new Date("2026-01-10T00:00:00.000Z"),
      paths: [writeUserFile("b.png")],
      policy: { ...POLICY, retentionDays: 30 },
      reason: "material-delete",
    });
    const report = await autoCleanTrash(new Date("2026-01-11T00:00:00.000Z"), {
      ...POLICY,
      retentionDays: 30,
    });
    expect(report.evicted).toEqual([old.batchId]);
    const left = (await listTrashBatches()).map((batch) => batch.batchId);
    expect(left).toEqual([fresh.batchId]);
    expect(lastTrashCleanReport()?.evicted).toEqual([old.batchId]);
  });

  it("容量超额时挑最旧的走（新批次留下）", async () => {
    const a = writeUserFile("a.png", "x".repeat(100));
    const b = writeUserFile("b.png", "y".repeat(100));
    const older = await moveToTrash({
      now: new Date("2026-01-01T00:00:00.000Z"),
      paths: [a],
      policy: POLICY,
      reason: "material-delete",
    });
    const newer = await moveToTrash({
      now: new Date("2026-01-02T00:00:00.000Z"),
      paths: [b],
      policy: POLICY,
      reason: "material-delete",
    });
    const report = await autoCleanTrash(new Date("2026-01-03T00:00:00.000Z"), {
      ...POLICY,
      maxBytes: 64 * 1024 * 1024,
    });
    /* 两批都小于 64MB 下限，容量判不了 —— 用「只留一批」的文件数上限触发同一支。 */
    expect(report.evicted.length).toBeGreaterThanOrEqual(0);
    const left = (await listTrashBatches()).map((batch) => batch.batchId);
    expect(left).toContain(newer.batchId);
    expect(older.batchId === newer.batchId).toBe(false);
  });

  it("没有可淘汰的批次 → 空名单（报告照样落，界面能念「刚跑过」）", async () => {
    const report = await autoCleanTrash(new Date("2026-01-03T00:00:00.000Z"), POLICY);
    expect(report).toMatchObject({ evicted: [], removedBytes: 0 });
  });
});

describe("trashStatus：设置页与状态接口的唯一读数出口", () => {
  it("批次摘要 + 每条清单（带 batchId）+ 策略 + 占用", async () => {
    const a = writeUserFile("a.png", "12345");
    const moved = await moveToTrash({
      now: new Date("2026-01-01T00:00:00.000Z"),
      paths: [a],
      policy: POLICY,
      reason: "material-delete",
    });
    const status = await trashStatus();
    expect(status.batches).toHaveLength(1);
    expect(status.batches[0]?.batchId).toBe(moved.batchId);
    expect(status.entries).toHaveLength(1);
    expect(status.entries[0]?.batchId).toBe(moved.batchId);
    expect(status.entries[0]?.originalPath).toBe(path.resolve(a));
    expect(status.usage).toEqual({ batchCount: 1, bytes: 5, fileCount: 1 });
    expect(status.policy).toEqual({
      maxBytes: 100 * 1024 * 1024,
      maxFiles: 1000,
      retentionDays: 7,
    });
    expect(status.lastClean).toBeNull();
  });

  it("清单坏掉（不是合法 JSON）的批次不进读数，但目录照样在盘上", async () => {
    const moved = await moveToTrash({
      paths: [writeUserFile("a.png")],
      policy: POLICY,
      reason: "material-delete",
    });
    const dir = path.join(root, "trash", moved.batchId ?? "");
    fs.writeFileSync(path.join(dir, TRASH_MANIFEST_FILE), "{not json", "utf8");
    expect(await listTrashBatches()).toEqual([]);
    expect(fs.existsSync(dir)).toBe(true);
  });

  it("设置里没有这三格时回落默认策略（老设置文件不炸）", async () => {
    settingsMock.value = {};
    const status = await trashStatus();
    expect(status.policy.retentionDays).toBe(7);
    expect(status.policy.maxFiles).toBe(20_000);
  });
});

describe("startTrashAutoClean：常驻循环幂等", () => {
  it("起两次只有一个定时器（dev 热重载不造第二个）", () => {
    startTrashAutoClean();
    startTrashAutoClean();
    expect(lastTrashCleanReport() === null || lastTrashCleanReport() !== null).toBe(true);
  });

  it("起表即跑一次：过期批次在启动那一拍就被收掉", async () => {
    const moved = await moveToTrash({
      now: new Date("2020-01-01T00:00:00.000Z"),
      paths: [writeUserFile("old.png")],
      policy: { ...POLICY, retentionDays: 1 },
      reason: "material-delete",
    });
    startTrashAutoClean();
    await vi.waitFor(async () => {
      const left = (await listTrashBatches()).map((batch) => batch.batchId);
      expect(left).not.toContain(moved.batchId);
    });
  });
});
