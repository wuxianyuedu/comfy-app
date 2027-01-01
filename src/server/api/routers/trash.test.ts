/**
 * `trash` 路由的集成用例（内存 SQLite + 临时回收站根，不碰工作树）。
 *
 * 这一路由只做「读与善后」（状态 / 恢复 / 彻底删 / 清空 / 手动清理）—— 每条
 * procedure 都要有真执行者（tRPC 挂载面判据），且越界输入必须**在碰磁盘之前**被拒。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settingsMock = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock("~/lib/app-settings/app-settings.server", () => ({
  getSettingsSync: () => settingsMock.value,
}));
vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { createCallerFactory } from "~/server/api/trpc";
import { trashRouter } from "~/server/api/routers/trash";
import { moveToTrash } from "~/lib/trash/trash-store.server";
import { makeCtx, trpcErrorCode } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(trashRouter);

let root = "";
let previousOverride: string | undefined;

function writeUserFile(rel: string, content = "bytes"): string {
  const abs = path.join(root, "user", rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  return abs;
}

beforeEach(() => {
  previousOverride = process.env["COMFYAPP_TRASH_ROOT"];
  root = fs.mkdtempSync(path.join(os.tmpdir(), "comfyapp-trash-router-"));
  process.env["COMFYAPP_TRASH_ROOT"] = path.join(root, "trash");
  settingsMock.value = {
    trashMaxBytes: 100 * 1024 * 1024,
    trashMaxFiles: 1000,
    trashRetentionDays: 7,
  };
});

afterEach(() => {
  if (previousOverride === undefined) {
    delete process.env["COMFYAPP_TRASH_ROOT"];
  } else {
    process.env["COMFYAPP_TRASH_ROOT"] = previousOverride;
  }
  fs.rmSync(root, { recursive: true, force: true });
});

describe("trash.status", () => {
  it("空回收站回空读数与默认策略", async () => {
    const res = await createCaller(makeCtx()).status();
    expect(res.batches).toEqual([]);
    expect(res.entries).toEqual([]);
    expect(res.usage).toEqual({ batchCount: 0, bytes: 0, fileCount: 0 });
    expect(res.policy.retentionDays).toBe(7);
  });

  it("有批次时列出批次与每条清单（都带 batchId）", async () => {
    const a = writeUserFile("a.png", "12345");
    const moved = await moveToTrash({ paths: [a], reason: "material-delete" });
    const res = await createCaller(makeCtx()).status();
    expect(res.batches.map((batch) => batch.batchId)).toEqual([moved.batchId]);
    expect(res.entries).toHaveLength(1);
    expect(res.entries[0]?.batchId).toBe(moved.batchId);
    expect(res.entries[0]?.originalPath).toBe(path.resolve(a));
  });
});

describe("trash.restore", () => {
  it("恢复回原路径，撞名并列不覆盖", async () => {
    const a = writeUserFile("a.png", "old");
    const moved = await moveToTrash({ paths: [a], reason: "material-delete" });
    fs.writeFileSync(a, "new", "utf8");
    const caller = createCaller(makeCtx());
    const status = await caller.status();
    const entry = status.entries[0];
    expect(entry).toBeDefined();
    const res = await caller.restore({
      batchId: moved.batchId ?? "",
      entryId: entry?.entryId ?? "",
    });
    expect(res.conflict).toBe(true);
    expect(fs.readFileSync(a, "utf8")).toBe("new");
  });

  it("批次 / 条目编号不合法 → BAD_REQUEST（不碰磁盘）", async () => {
    const caller = createCaller(makeCtx());
    expect(
      await trpcErrorCode(caller.restore({ batchId: "../../etc", entryId: "files/0/a.png" })),
    ).toBe("BAD_REQUEST");
    expect(
      await trpcErrorCode(
        caller.restore({ batchId: "20260101-000000-material-abc123", entryId: "../x" }),
      ),
    ).toBe("BAD_REQUEST");
  });

  it("条目读不到 → BAD_REQUEST + 可读文案", async () => {
    const a = writeUserFile("a.png");
    const moved = await moveToTrash({ paths: [a], reason: "material-delete" });
    const caller = createCaller(makeCtx());
    expect(
      await trpcErrorCode(
        caller.restore({ batchId: moved.batchId ?? "", entryId: "files/9/nope.png" }),
      ),
    ).toBe("BAD_REQUEST");
  });
});

describe("trash.purgeBatch / purgeAll / cleanNow", () => {
  it("purgeBatch 删掉整批；批次号不合法 → BAD_REQUEST", async () => {
    const moved = await moveToTrash({ paths: [writeUserFile("a.png")], reason: "material-delete" });
    const caller = createCaller(makeCtx());
    expect(await caller.purgeBatch({ batchId: moved.batchId ?? "" })).toEqual({ ok: true });
    expect((await caller.status()).batches).toEqual([]);
    expect(await trpcErrorCode(caller.purgeBatch({ batchId: "../../etc" }))).toBe("BAD_REQUEST");
  });

  it("purgeAll 清空全部并回批数", async () => {
    await moveToTrash({ paths: [writeUserFile("a.png")], reason: "material-delete" });
    await moveToTrash({ paths: [writeUserFile("b.png")], reason: "material-delete" });
    const caller = createCaller(makeCtx());
    expect(await caller.purgeAll()).toEqual({ removedBatches: 2 });
    expect((await caller.status()).batches).toEqual([]);
  });

  it("cleanNow 按配额淘汰过期批次并回报告", async () => {
    const moved = await moveToTrash({
      now: new Date("2020-01-01T00:00:00.000Z"),
      paths: [writeUserFile("old.png")],
      reason: "material-delete",
      policy: { maxBytes: 100 * 1024 * 1024, maxFiles: 1000, retentionDays: 1 },
    });
    const caller = createCaller(makeCtx());
    const report = await caller.cleanNow();
    expect(report.evicted).toContain(moved.batchId);
    expect((await caller.status()).batches).toEqual([]);
  });
});
