/**
 * 备份结果 → 用户可见文案（`backupNotice`）的读数口径：成功时必须把 CAS 素材份数念出来，
 * 0 个要说清「不含素材」及原因（默认根空 = info；已配置的根里没有对象目录 = warn），
 * 不能让「0 个素材的快照」与「完整备份」长得一样。
 */
import { describe, expect, it } from "vitest";

import { backupNotice, restoreNotice } from "../scripts/db/db-backup-core.mjs";

describe("backupNotice 念 CAS 素材份数", () => {
  it("成功时念出「N 个 CAS 素材（复用 / 复制）」", () => {
    const withCas = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: [],
      blobs: {
        count: 4,
        copied: 1,
        skipped: 3,
        casIncluded: true,
        casDirPresent: true,
        casEmpty: null,
      },
    });
    expect(withCas?.level).toBe("info");
    expect(withCas?.lines.join("")).toContain("4 个 CAS 素材（复用 3 / 复制 1）");
  });

  it("0 个素材：warn 档要说清「不含 CAS 素材」与是哪个根", () => {
    const warnEmpty = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: [],
      blobs: {
        count: 0,
        copied: 0,
        skipped: 0,
        casIncluded: true,
        casDirPresent: false,
        casEmpty: { level: "warn", text: "已配置的存储根 /mnt/nas 里没有 CAS 对象目录" },
      },
    });
    expect(warnEmpty?.level).toBe("warn");
    const text = warnEmpty?.lines.join("") ?? "";
    expect(text).toContain("不含 CAS 素材");
    expect(text).toContain("/mnt/nas");
  });

  it("0 个素材：默认根真的空仍是 info，但读数照样念出来", () => {
    const emptyDefault = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: [],
      blobs: {
        count: 0,
        copied: 0,
        skipped: 0,
        casIncluded: true,
        casDirPresent: false,
        casEmpty: { level: "info", text: "默认存储根还没有 CAS 对象目录（还没有素材入库过）" },
      },
    });
    expect(emptyDefault?.level).toBe("info");
    expect(emptyDefault?.lines.join("")).toContain("不含 CAS 素材（0 个）");
  });

  it("不涉及 CAS 的那一档（退路备份）不加读数行", () => {
    const noCas = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: [],
      blobs: { count: 0, copied: 0, skipped: 0, casIncluded: false },
    });
    expect(noCas?.lines).toHaveLength(1);
  });

  it("失败时仍讲清「没有这一份可以回退」", () => {
    const failed = backupNotice({ ok: false, reason: "存储根不存在或挂载失联（/mnt/nas）" });
    expect(failed?.level).toBe("warn");
    const text = failed?.lines.join("") ?? "";
    expect(text).toContain("挂载失联");
    expect(text).toContain("没有这一份可以回退");
  });

  it("轮转后清理了未引用对象：念出个数与释放字节数", () => {
    const withCleanup = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: ["db-backup-old.sqlite"],
      cleanup: { ok: true, removed: ["objects/sha256/aa/aa"], kept: 3, freedBytes: 1234 },
    });
    expect(withCleanup?.level).toBe("info");
    const text = withCleanup?.lines.join("") ?? "";
    expect(text).toContain("已清理未被引用的备份对象：1 个（释放 1234 字节）");
  });

  it("清单损坏导致清理被拒：升到 warn 并念出原因", () => {
    const refused = backupNotice({
      ok: true,
      file: "/x",
      name: "db-backup-x.sqlite",
      size: 1,
      pruned: [],
      cleanup: { ok: false, reason: "快照清单损坏（manifest.json），拒绝清理" },
    });
    expect(refused?.level).toBe("warn");
    expect(refused?.lines.join("")).toContain("备份对象清理被拒");
    expect(refused?.lines.join("")).toContain("拒绝清理");
  });
});

describe("restoreNotice", () => {
  it("失败说原因、成功说退路", () => {
    const restored = restoreNotice({
      status: "restored",
      from: "db-backup-a.sqlite",
      safetyBackup: "db-backup-b.sqlite",
    });
    expect(restored?.lines.join("")).toContain("db-backup-b.sqlite");
    const failed = restoreNotice({ status: "failed", reason: "存储根未初始化", from: null });
    expect(failed?.lines.join("")).toContain("存储根未初始化");
  });
});
