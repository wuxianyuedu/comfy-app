/**
 * `pnpm db:cas-gc`：CAS 孤儿巡检默认只读，`--delete` 才删；
 * 引用面按整库文本里的 CAS 逻辑地址保守判定。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { extractCasHashes, planCasGc, runCasGc, usageReject } from "../scripts/db/cas-gc.mjs";

const HASH_A = `aa${"1".repeat(62)}`;
const HASH_B = `bb${"2".repeat(62)}`;

describe("extractCasHashes", () => {
  it("只收合法 CAS 逻辑地址（前缀与哈希前两位一致），普通文本 / 裸哈希不算引用", () => {
    const text = [
      `封面 /api/generated/objects/sha256/aa/${HASH_A}`,
      `坏前缀 /api/generated/objects/sha256/cc/${HASH_A}`,
      "太短 /api/generated/objects/sha256/bb/short",
      HASH_B,
    ].join("\n");
    expect(extractCasHashes(text)).toEqual([HASH_A]);
    expect(extractCasHashes("没有引用")).toEqual([]);
  });
});

describe("planCasGc", () => {
  it("被引用的对象不算孤儿；孤儿计字节数", () => {
    const plan = planCasGc(
      [
        { file: "a", sha256: HASH_A, size: 10 },
        { file: "b", sha256: HASH_B, size: 20 },
      ],
      new Set([HASH_A]),
    );
    expect(plan).toMatchObject({
      orphanBytes: 20,
      orphanCount: 1,
      referenced: 1,
      total: 2,
    });
    expect(plan.orphans.map((o) => o.sha256)).toEqual([HASH_B]);
  });
});

describe("usageReject", () => {
  it("未知参数拒绝，--json / --delete 放行", () => {
    expect(usageReject(["--json", "--delete"])).toBeNull();
    expect(usageReject(["--bogus"])?.code).toBe(2);
  });
});

describe("runCasGc —— 默认只读巡检、--delete 才删孤儿", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "cas-gc-"));
  });
  afterEach(() => {
    fs.rmSync(root, { force: true, recursive: true });
  });

  function seed(): { blobA: string; blobB: string } {
    const db = new DatabaseSync(path.join(root, "db.sqlite"));
    try {
      db.exec("CREATE TABLE asset (id TEXT PRIMARY KEY, local_path TEXT, name TEXT)");
      db.prepare("INSERT INTO asset (id, local_path, name) VALUES (?, ?, ?)").run(
        "a1",
        `/api/generated/objects/sha256/aa/${HASH_A}`,
        "雨夜",
      );
    } finally {
      db.close();
    }
    const storageRoot = path.join(root, "generated");
    fs.mkdirSync(storageRoot, { recursive: true });
    fs.writeFileSync(
      path.join(storageRoot, ".comfyapp-storage.json"),
      JSON.stringify({ kind: "comfyapp-storage", version: 1 }),
    );
    const objectsRoot = path.join(storageRoot, "objects", "sha256");
    const blobA = path.join(objectsRoot, "aa", HASH_A);
    const blobB = path.join(objectsRoot, "bb", HASH_B);
    fs.mkdirSync(path.dirname(blobA), { recursive: true });
    fs.mkdirSync(path.dirname(blobB), { recursive: true });
    fs.writeFileSync(blobA, "AAA");
    fs.writeFileSync(blobB, "BBBB");
    return { blobA, blobB };
  }

  it("只读巡检报出孤儿但不动磁盘；--delete 后只删孤儿、保留被引用对象", () => {
    const { blobA, blobB } = seed();
    const env = { COMFYAPP_GENERATED_ROOT: path.join(root, "generated") };

    const dryRun = runCasGc({ env, root });
    expect(dryRun.ok).toBe(true);
    if (!dryRun.ok) {
      throw new Error("expected dry-run result");
    }
    expect(dryRun).toMatchObject({
      deleted: 0,
      orphanCount: 1,
      referenced: 1,
      referencedTotalInDb: 1,
      total: 2,
    });
    expect(dryRun.orphans.map((o) => o.sha256)).toEqual([HASH_B]);
    expect(fs.existsSync(blobB)).toBe(true);

    const result = runCasGc({ deleteOrphanFiles: true, env, root });
    expect(result.ok).toBe(true);
    expect(result).toMatchObject({ deleted: 1, failed: [], freedBytes: 4 });
    expect(fs.existsSync(blobB)).toBe(false);
    expect(fs.existsSync(blobA)).toBe(true);

    /* 再跑一次幂等：已无孤儿。 */
    const again = runCasGc({ deleteOrphanFiles: true, env, root });
    expect(again).toMatchObject({ deleted: 0, orphanCount: 0, referenced: 1, total: 1 });
  });

  it("库不存在时退 2 且不扫盘", () => {
    const result = runCasGc({ root, env: {} });
    expect(result).toMatchObject({ code: 2, ok: false });
  });

  it("配置的共享存储根失联时退 1 并带根路径（不误报 0 个孤儿）", () => {
    seed();
    const missingRoot = path.join(root, "missing-generated-root");
    const result = runCasGc({
      root,
      env: { COMFYAPP_GENERATED_ROOT: missingRoot },
    });
    expect(result.ok).toBe(false);
    if (result.ok) {
      throw new Error("expected failure");
    }
    expect(result.code).toBe(1);
    expect(result.reason).toContain(missingRoot);
  });

  it("备份产物清单引用的对象不被当孤儿删除", () => {
    const { blobA } = seed();
    /* blobB 不在 DB CAS 引用里，但被备份快照的 artifacts 清单引用。 */
    const backupRoot = path.join(root, "data", "backups");
    const snapshotDir = path.join(backupRoot, "snapshots", "20260101-000000-000");
    fs.mkdirSync(snapshotDir, { recursive: true });
    fs.writeFileSync(
      path.join(snapshotDir, "manifest.json"),
      JSON.stringify({
        version: 1,
        createdAt: "2026-01-01T00:00:00.000Z",
        appData: null,
        database: {
          file: "db-backup-20260101-000000-000.sqlite",
          sha256: "f".repeat(64),
          size: 1,
          tables: 1,
        },
        blobs: [],
        artifacts: [{ path: "image/m/m/task-1/img.png", sha256: HASH_B, size: 4 }],
        integrity: {
          algorithm: "sha256",
          blobCount: 0,
          totalBytes: 0,
          artifactCount: 1,
          artifactBytes: 4,
        },
      }),
      "utf8",
    );
    const env = { COMFYAPP_GENERATED_ROOT: path.join(root, "generated") };

    const result = runCasGc({ deleteOrphanFiles: true, env, root });
    expect(result.ok, JSON.stringify(result)).toBe(true);
    if (!result.ok) {
      throw new Error("expected gc result");
    }
    expect(result.orphanCount).toBe(0);
    expect(result.deleted).toBe(0);
    expect(fs.existsSync(blobA)).toBe(true);
    expect(fs.existsSync(path.join(root, "generated", "objects", "sha256", "bb", HASH_B))).toBe(
      true,
    );
  });
});
