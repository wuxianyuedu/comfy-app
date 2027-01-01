/**
 * 项目回收站的**纯判定**用例：批次命名 / 清单解析 / 配额淘汰 / 冲突命名。
 *
 * 这一层的错法都是「静默」的 —— 清单半份就恢复错地方、淘汰挑错批次就删掉用户
 * 还能救的文件。所以每条用例钉的是「判据本身」：喂坏值回 null、挑最旧的先走。
 */
import { describe, expect, it } from "vitest";

import {
  TRASH_DEFAULT_MAX_BYTES,
  TRASH_DEFAULT_MAX_FILES,
  TRASH_DEFAULT_RETENTION_DAYS,
  TRASH_FILES_SUBDIR,
  TRASH_MANIFEST_FILE,
  TRASH_RETENTION_DAYS_MAX,
  TRASH_RETENTION_DAYS_MIN,
  batchDirName,
  compactStamp,
  conflictName,
  expiryOf,
  isValidBatchId,
  isValidEntryId,
  isTrashReason,
  normalizeMaxBytes,
  normalizeMaxFiles,
  normalizeRetentionDays,
  parseTrashManifest,
  selectEvictions,
  summarizeBatch,
  toTrashPolicy,
  trashReasonLabel,
  trashUsageOf,
  type TrashBatchSummary,
  type TrashManifest,
} from "./trash-spec";

function manifestOf(over: Partial<TrashManifest> = {}): TrashManifest {
  return {
    batchId: "20260101-120000-material-abc123",
    createdAt: "2026-01-01T12:00:00.000Z",
    entries: [
      {
        deletedAt: "2026-01-01T12:00:00.000Z",
        entryId: "files/0/a.png",
        expiresAt: "2026-01-08T12:00:00.000Z",
        fileCount: 1,
        isDirectory: false,
        originalPath: "/root/generated/materials/p1/ref/a.png",
        reason: "material-delete",
        sizeBytes: 10,
      },
    ],
    ...over,
  };
}

function batchOf(over: Partial<TrashBatchSummary>): TrashBatchSummary {
  return {
    batchId: "20260101-120000-material-abc123",
    createdAt: "2026-01-01T12:00:00.000Z",
    entryCount: 1,
    expiresAt: "2026-01-08T12:00:00.000Z",
    fileCount: 1,
    reasons: ["material-delete"],
    sizeBytes: 10,
    ...over,
  };
}

describe("目录名与常量的唯一出处", () => {
  it("回收站目录、清单名、files 子层都是可读且跨平台合法的字面量", () => {
    expect(TRASH_FILES_SUBDIR).toBe("files");
    expect(TRASH_MANIFEST_FILE).toBe("manifest.json");
    expect(TRASH_DEFAULT_RETENTION_DAYS).toBeGreaterThan(0);
    expect(TRASH_DEFAULT_MAX_BYTES).toBeGreaterThan(0);
    expect(TRASH_DEFAULT_MAX_FILES).toBeGreaterThan(0);
  });

  it("compactStamp：本地时刻 YYYYMMDD-HHmmss（不足位补零）", () => {
    expect(compactStamp(new Date(2026, 0, 2, 3, 4, 5))).toBe("20260102-030405");
  });

  it("batchDirName 带上原因 token 与随机后缀，且它自身就是合法 batchId", () => {
    const name = batchDirName(new Date(2026, 0, 2, 3, 4, 5), "material-delete", "ab12cd");
    expect(name).toBe("20260102-030405-material-ab12cd");
    expect(isValidBatchId(name)).toBe(true);
  });
});

describe("形态判据（外来输入一律先过这一关）", () => {
  it("isValidBatchId 只认 <时刻>-<token>-<后缀> 那一形", () => {
    expect(isValidBatchId("20260101-120000-material-abc123")).toBe(true);
    for (const bad of ["", "abc", "../../etc", "20260101-120000-material-", null, 42, undefined]) {
      expect(isValidBatchId(bad)).toBe(false);
    }
  });

  it("isValidEntryId 只认 files/<n>/<名字>，且不许穿目录", () => {
    expect(isValidEntryId("files/0/a.png")).toBe(true);
    expect(isValidEntryId("files/12/中文 名字.png")).toBe(true);
    for (const bad of ["files/0/../x", "files/0/a/b", "a.png", "files/x/a", null, 7]) {
      expect(isValidEntryId(bad)).toBe(false);
    }
  });

  it("isTrashReason 只认已登记的原因词表，未知值不冒充", () => {
    expect(isTrashReason("material-delete")).toBe(true);
    expect(isTrashReason("unknown")).toBe(false);
    expect(isTrashReason("toString")).toBe(false);
    expect(isTrashReason(1)).toBe(false);
  });

  it("trashReasonLabel 给出人能读的那句话", () => {
    expect(trashReasonLabel("material-delete")).toBe("删除素材");
  });
});

describe("parseTrashManifest：坏值一律回 null（不抛）", () => {
  it("合法清单整份读回", () => {
    const parsed = parseTrashManifest(manifestOf());
    expect(parsed).not.toBeNull();
    expect(parsed?.entries).toHaveLength(1);
  });

  it("不是对象 / 缺键 / 键类型不对 → null", () => {
    for (const bad of [null, 42, "x", [], {}, { batchId: "x" }]) {
      expect(parseTrashManifest(bad)).toBeNull();
    }
  });

  it("batchId 不合法 / createdAt 解析不了 → null", () => {
    expect(parseTrashManifest({ ...manifestOf(), batchId: "bad" })).toBeNull();
    expect(parseTrashManifest({ ...manifestOf(), createdAt: "not-a-date" })).toBeNull();
  });

  it("任意一条条目字段不成立 → 整份作废（半份清单会搬错地方）", () => {
    const base = manifestOf();
    const entry = base.entries[0]!;
    const badEntries = [
      { ...entry, entryId: "../a.png" },
      { ...entry, originalPath: "" },
      { ...entry, expiresAt: "?" },
      { ...entry, reason: "unknown" },
      { ...entry, sizeBytes: -1 },
      { ...entry, fileCount: 1.5 },
      { ...entry, isDirectory: "yes" },
    ];
    for (const bad of badEntries) {
      expect(parseTrashManifest({ ...base, entries: [bad] })).toBeNull();
    }
    expect(parseTrashManifest({ ...base, entries: [null] })).toBeNull();
  });
});

describe("summarizeBatch：一批的读数从清单算出来", () => {
  it("累加体量与文件数、去重原因、取最早过期时刻", () => {
    const manifest = manifestOf({
      entries: [
        {
          deletedAt: "2026-01-01T12:00:00.000Z",
          entryId: "files/0/a.png",
          expiresAt: "2026-01-08T12:00:00.000Z",
          fileCount: 1,
          isDirectory: false,
          originalPath: "/a.png",
          reason: "material-delete",
          sizeBytes: 10,
        },
        {
          deletedAt: "2026-01-01T12:00:00.000Z",
          entryId: "files/1/b.png",
          expiresAt: "2026-01-03T12:00:00.000Z",
          fileCount: 4,
          isDirectory: true,
          originalPath: "/b",
          reason: "material-delete",
          sizeBytes: 90,
        },
      ],
    });
    const summary = summarizeBatch(manifest);
    expect(summary).toMatchObject({
      batchId: manifest.batchId,
      entryCount: 2,
      expiresAt: "2026-01-03T12:00:00.000Z",
      fileCount: 5,
      reasons: ["material-delete"],
      sizeBytes: 100,
    });
  });

  it("空清单按 createdAt 兜过期时刻（不回 undefined）", () => {
    const summary = summarizeBatch(manifestOf({ entries: [] }));
    expect(summary.expiresAt).toBe("2026-01-01T12:00:00.000Z");
    expect(summary.entryCount).toBe(0);
  });
});

describe("配额三格的夹取与回落", () => {
  it("expiryOf = deletedAt + 天数", () => {
    expect(expiryOf(new Date("2026-01-01T00:00:00.000Z"), 7)).toBe("2026-01-08T00:00:00.000Z");
  });

  it("保留天数夹进区间、坏值回落默认", () => {
    expect(normalizeRetentionDays(0)).toBe(TRASH_RETENTION_DAYS_MIN);
    expect(normalizeRetentionDays(9999)).toBe(TRASH_RETENTION_DAYS_MAX);
    expect(normalizeRetentionDays(3.4)).toBe(3);
    expect(normalizeRetentionDays("7")).toBe(TRASH_DEFAULT_RETENTION_DAYS);
    expect(normalizeRetentionDays(undefined)).toBe(TRASH_DEFAULT_RETENTION_DAYS);
  });

  it("容量上限夹进区间、坏值回落默认", () => {
    expect(normalizeMaxBytes(1)).toBe(64 * 1024 * 1024);
    expect(normalizeMaxBytes(Number.POSITIVE_INFINITY)).toBe(TRASH_DEFAULT_MAX_BYTES);
    expect(normalizeMaxBytes(Number.NaN)).toBe(TRASH_DEFAULT_MAX_BYTES);
  });

  it("文件数上限：负数回 0（0 = 不限制），坏值回落默认", () => {
    expect(normalizeMaxFiles(-5)).toBe(0);
    expect(normalizeMaxFiles(0)).toBe(0);
    expect(normalizeMaxFiles(null)).toBe(TRASH_DEFAULT_MAX_FILES);
  });

  it("toTrashPolicy 把三格收成一份策略", () => {
    const policy = toTrashPolicy({ maxBytes: 1, maxFiles: 2, retentionDays: 3 });
    expect(policy.retentionDays).toBe(3);
    expect(policy.maxFiles).toBe(2);
    expect(policy.maxBytes).toBe(64 * 1024 * 1024);
  });
});

describe("selectEvictions：过期先走，然后最旧优先", () => {
  const now = new Date("2026-01-10T00:00:00.000Z");
  const MB = 1024 * 1024;
  const loose = toTrashPolicy({
    maxBytes: 100 * MB,
    maxFiles: 100,
    retentionDays: 7,
  });

  it("没过期、没超额 → 一条都不淘汰", () => {
    const batches = [
      batchOf({ batchId: "20260101-120000-material-aaa", expiresAt: "2026-02-01T00:00:00.000Z" }),
    ];
    expect(selectEvictions(batches, loose, now)).toEqual([]);
  });

  it("过期的批次一律淘汰（哪怕没超额）", () => {
    const batches = [
      batchOf({ batchId: "20260101-120000-material-aaa", expiresAt: "2026-01-05T00:00:00.000Z" }),
      batchOf({ batchId: "20260102-120000-material-bbb", expiresAt: "2026-02-05T00:00:00.000Z" }),
    ];
    expect(selectEvictions(batches, loose, now)).toEqual(["20260101-120000-material-aaa"]);
  });

  it("容量超额 → 从最旧的开始淘汰，直到回到上限内", () => {
    const batches = [
      batchOf({
        batchId: "20260103-120000-material-ccc",
        createdAt: "2026-01-03T12:00:00.000Z",
        expiresAt: "2026-02-01T00:00:00.000Z",
        sizeBytes: 60 * MB,
      }),
      batchOf({
        batchId: "20260101-120000-material-aaa",
        createdAt: "2026-01-01T12:00:00.000Z",
        expiresAt: "2026-02-01T00:00:00.000Z",
        sizeBytes: 60 * MB,
      }),
    ];
    expect(selectEvictions(batches, loose, now)).toEqual(["20260101-120000-material-aaa"]);
  });

  it("文件数超额同一条口径（按最旧走）", () => {
    const policy = toTrashPolicy({ maxBytes: 100 * MB, maxFiles: 2, retentionDays: 7 });
    const batches = [
      batchOf({
        batchId: "20260104-120000-material-ddd",
        createdAt: "2026-01-04T12:00:00.000Z",
        expiresAt: "2026-02-01T00:00:00.000Z",
        fileCount: 2,
      }),
      batchOf({
        batchId: "20260102-120000-material-bbb",
        createdAt: "2026-01-02T12:00:00.000Z",
        expiresAt: "2026-02-01T00:00:00.000Z",
        fileCount: 2,
      }),
    ];
    expect(selectEvictions(batches, policy, now)).toEqual(["20260102-120000-material-bbb"]);
  });

  it("maxFiles = 0 表示不限制文件数（只按容量判）", () => {
    const policy = toTrashPolicy({ maxBytes: 100 * MB, maxFiles: 0, retentionDays: 7 });
    const batches = [
      batchOf({
        batchId: "20260104-120000-material-ddd",
        createdAt: "2026-01-04T12:00:00.000Z",
        expiresAt: "2026-02-01T00:00:00.000Z",
        fileCount: 9999,
        sizeBytes: 10,
      }),
    ];
    expect(selectEvictions(batches, policy, now)).toEqual([]);
  });
});

describe("conflictName：撞名并列，绝不覆盖", () => {
  it("保留扩展名、放在同一目录", () => {
    expect(conflictName("/a/b/c.png", 1)).toBe("/a/b/c (恢复 1).png");
    expect(conflictName("/a/b/c.png", 2)).toBe("/a/b/c (恢复 2).png");
  });

  it("没有扩展名 / 带点开头的名字不拆错", () => {
    expect(conflictName("/a/b/readme", 1)).toBe("/a/b/readme (恢复 1)");
    expect(conflictName("/a/b/.hidden", 1)).toBe("/a/b/.hidden (恢复 1)");
  });

  it("Windows 分隔符形态也认", () => {
    expect(conflictName(String.raw`C:\x\y.png`, 1)).toBe(String.raw`C:\x\y (恢复 1).png`);
  });
});

describe("trashUsageOf：整站占用从批次摘要算", () => {
  it("累加批数 / 体量 / 文件数", () => {
    const usage = trashUsageOf([
      batchOf({ sizeBytes: 10, fileCount: 2 }),
      batchOf({ batchId: "20260102-120000-material-bbb", sizeBytes: 5, fileCount: 3 }),
    ]);
    expect(usage).toEqual({ batchCount: 2, bytes: 15, fileCount: 5 });
  });

  it("空回收站归零", () => {
    expect(trashUsageOf([])).toEqual({ batchCount: 0, bytes: 0, fileCount: 0 });
  });
});
