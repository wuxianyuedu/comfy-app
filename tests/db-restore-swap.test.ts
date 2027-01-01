/**
 * 恢复换主库的**故障注入**判据（`scripts/db/db-restore-swap.mjs`）。
 *
 * 钉的是「任一步失败都回到换之前那份库」：
 *   · 新文件还没准备好（拷贝抛错 / 写半份）⇒ 旧库与 WAL 一个字节都不动；
 *   · 旧三件挪进回滚目录时失败 ⇒ 已挪走的那几件按反序挪回原位；
 *   · 新文件 rename 上位时失败 ⇒ 同上，旧库 + WAL 数据可读；
 *   · 应用数据那半失败 ⇒ 不算 `restored`，标记保留，库据实报告已换好。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyPendingRestore,
  backupDir,
  createBackup,
  readRestoreRequest,
  requestRestore,
} from "../scripts/db/db-backup-core.mjs";

let root: string;
let dbFile: string;
let databaseUrl: string;

/** 往现有库里追加一批只落在 WAL 里的已提交写入（不 checkpoint）。
 *  @param {string[]} rows 进 WAL 的增量行
 *  @returns {{close: () => void, wal: string}} */
function seedWalDb(rows: Array<string>): { close: () => void; wal: string } {
  const db = new DatabaseSync(dbFile);
  /* 一个只读读者握着快照：写者关库时 checkpoint 拿不到锁，WAL 里的增量留住。 */
  const reader = new DatabaseSync(dbFile, { readOnly: true, open: true });
  reader.prepare("SELECT count(*) AS c FROM t").get();
  db.exec("PRAGMA wal_autocheckpoint = 0");
  for (const v of rows) {
    db.prepare("INSERT INTO t (v) VALUES (?)").run(v);
  }
  db.close();
  return {
    wal: `${dbFile}-wal`,
    close: () => {
      reader.close();
    },
  };
}

/** 读出当前库的全部值（升序）。 @returns {string[]} */
function readValues(): Array<string> {
  const db = new DatabaseSync(dbFile, { readOnly: true, open: true });
  try {
    return db
      .prepare("SELECT v FROM t ORDER BY id")
      .all()
      .map((row) => String(row["v"]));
  } finally {
    db.close();
  }
}

/** 根目录下残留的换库中间件（临时文件 / 回滚目录）。 @returns {string[]} */
function swapLeftovers(): Array<string> {
  return fs
    .readdirSync(root)
    .filter((name) => name.includes(".stage.tmp") || name.startsWith(".db-restore-rollback-"));
}

/** 造一份可恢复的备份并写标记。 @param {Array<string>} baseRows @returns {string} 备份文件名 */
function makeBackupAndRequest(baseRows: Array<string>): string {
  const seed = new DatabaseSync(dbFile);
  seed.exec("PRAGMA journal_mode = WAL");
  seed.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)");
  for (const v of baseRows) {
    seed.prepare("INSERT INTO t (v) VALUES (?)").run(v);
  }
  seed.close();
  const made = createBackup(root, { databaseUrl });
  expect(made.ok, JSON.stringify(made)).toBe(true);
  if (!made.ok) {
    throw new Error("备份失败");
  }
  expect(requestRestore(root, made.name).ok).toBe(true);
  return made.name;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "db-restore-swap-"));
  dbFile = path.join(root, "db.sqlite");
  databaseUrl = `file:${dbFile}`;
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("准备新文件阶段失败：一个字节都不动", () => {
  it("拷贝抛错（磁盘满 / 只读）：旧库可读、WAL 未被删、标记保留", () => {
    const from = makeBackupAndRequest(["备份里的数据"]);
    /* 备份之后再写两行进 WAL：失败之后这两行必须还在。 */
    const walSeed = seedWalDb(["WAL 里的改动"]);
    const walBefore = fs.statSync(walSeed.wal).size;
    expect(walBefore).toBeGreaterThan(0);
    const before = fs.statSync(dbFile).size;

    const realCopy = fs.copyFileSync;
    const copy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest) => {
      if (String(dest).includes(".stage.tmp")) {
        throw Object.assign(new Error("ENOSPC: 磁盘满"), { code: "ENOSPC" });
      }
      realCopy(src, dest);
    });
    const result = applyPendingRestore(root, { databaseUrl });
    copy.mockRestore();
    walSeed.close();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.from).toBe(from);
    expect(result.reason).toContain("准备新库文件失败");
    // 旧库与 WAL 原样留着，WAL 里那两行读得出来
    expect(fs.statSync(dbFile).size).toBe(before);
    expect(readValues()).toEqual(["备份里的数据", "WAL 里的改动"]);
    // 标记保留（下次启动重试）
    expect(readRestoreRequest(root)).not.toBeNull();
    // 不合格的临时件不留
    expect(swapLeftovers()).toEqual([]);
  });

  it("拷贝写半份（大小 / 哈希不符）：判失败且库不动", () => {
    makeBackupAndRequest(["备份里的数据"]);
    const before = fs.readFileSync(dbFile);

    const realCopy = fs.copyFileSync;
    const copy = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest) => {
      if (String(dest).includes(".stage.tmp")) {
        const body = fs.readFileSync(src);
        fs.writeFileSync(dest, body.subarray(0, Math.max(1, Math.floor(body.length / 2))));
        return;
      }
      realCopy(src, dest);
    });
    const result = applyPendingRestore(root, { databaseUrl });
    copy.mockRestore();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.reason).toMatch(/大小不符|哈希与备份不一致/);
    expect(fs.readFileSync(dbFile).equals(before)).toBe(true);
    expect(readRestoreRequest(root)).not.toBeNull();
    expect(swapLeftovers()).toEqual([]);
  });
});

describe("替换阶段失败：旧三件反序回滚", () => {
  it("新文件 rename 到主库失败：旧库 + WAL 数据都在，无残留", () => {
    makeBackupAndRequest(["备份里的数据"]);
    const walSeed = seedWalDb(["WAL 里的改动"]);

    const realRename = fs.renameSync;
    const rename = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      /* 只拦「新文件上位」那一次：回滚时把旧库 rename 回原位必须放行。 */
      if (String(to) === dbFile && String(from).includes(".stage.tmp")) {
        throw Object.assign(new Error("EACCES: 拒绝访问"), { code: "EACCES" });
      }
      realRename(from, to);
    });
    const result = applyPendingRestore(root, { databaseUrl });
    rename.mockRestore();
    walSeed.close();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.reason).toContain("换文件失败");
    expect(result.reason).toContain("挪回原位");
    // 旧库与 WAL 都回到了原位，数据读得出来
    expect(readValues()).toEqual(["备份里的数据", "WAL 里的改动"]);
    expect(readRestoreRequest(root)).not.toBeNull();
    expect(swapLeftovers()).toEqual([]);
  });

  it("挪旧 -wal 进回滚目录失败：已经挪走的主库挪回原位", () => {
    makeBackupAndRequest(["备份里的数据"]);
    const walSeed = seedWalDb(["WAL 里的改动"]);

    const realRename = fs.renameSync;
    const rename = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (String(from) === `${dbFile}-wal` && String(to).includes(".db-restore-rollback-")) {
        throw Object.assign(new Error("EBUSY: 被占用"), { code: "EBUSY" });
      }
      realRename(from, to);
    });
    const result = applyPendingRestore(root, { databaseUrl });
    rename.mockRestore();
    walSeed.close();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.reason).toContain("挪不动 db.sqlite-wal");
    expect(readValues()).toEqual(["备份里的数据", "WAL 里的改动"]);
    expect(readRestoreRequest(root)).not.toBeNull();
    expect(swapLeftovers()).toEqual([]);
  });
});

describe("换库成功：旧库与 WAL 的退路可回滚", () => {
  it("退路备份里含 WAL 中未 checkpoint 的数据；无换库中间件残留", () => {
    makeBackupAndRequest(["备份里的数据"]);
    const walSeed = seedWalDb(["WAL 里的改动"]);

    const result = applyPendingRestore(root, { databaseUrl });
    walSeed.close();

    expect(result.status, JSON.stringify(result)).toBe("restored");
    if (result.status !== "restored") {
      return;
    }
    // 库回到了备份那一刻的状态
    expect(readValues()).toEqual(["备份里的数据"]);
    expect(swapLeftovers()).toEqual([]);
    // 退路备份里找得回 WAL 里那批「换库后会被丢掉」的改动
    expect(result.safetyBackup).not.toBeNull();
    const safetyFile = path.join(backupDir(root), result.safetyBackup ?? "");
    const safety = new DatabaseSync(safetyFile, { readOnly: true, open: true });
    try {
      expect(
        safety
          .prepare("SELECT v FROM t ORDER BY id")
          .all()
          .map((row) => String(row["v"])),
      ).toEqual(["备份里的数据", "WAL 里的改动"]);
    } finally {
      safety.close();
    }
    // 旧 WAL / SHM 不再留在主库旁（salt 与新主库不匹配）
    expect(fs.existsSync(`${dbFile}-wal`)).toBe(false);
    expect(fs.existsSync(`${dbFile}-shm`)).toBe(false);
    expect(readRestoreRequest(root)).toBeNull();
  });
});

describe("应用数据那半失败：不算 restored，标记保留", () => {
  it("库已换好但应用数据没恢复 ⇒ failed + databaseRestored，下次启动重试", () => {
    fs.mkdirSync(path.join(root, "data"), { recursive: true });
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
    /* 第二份（非设置文件）走普通复制路径 —— mock 拦在它身上，失败发生在换库之后。 */
    fs.writeFileSync(path.join(root, "data", "llm-secret.key"), "secret-bytes");
    const from = makeBackupAndRequest(["备份里的数据"]);
    const pending = readRestoreRequest(root);
    expect(pending?.appDataDir).toBeTruthy();
    const original = fs.copyFileSync;
    const spam = vi.spyOn(fs, "copyFileSync").mockImplementation((src, dest, mode) => {
      if (String(src).includes(pending?.appDataDir ?? "missing")) {
        const error = new Error("EACCES: 拒绝访问");
        (error as NodeJS.ErrnoException).code = "EACCES";
        throw error;
      }
      original(src, dest, mode);
    });
    const result = applyPendingRestore(root, { databaseUrl });
    spam.mockRestore();

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.databaseRestored).toBe(true);
    expect(result.from).toBe(from);
    expect(result.reason).toContain("本机应用数据没能恢复");
    // 库确实已换成备份内容；标记留着，下次启动重试应用数据那半
    expect(readValues()).toEqual(["备份里的数据"]);
    expect(readRestoreRequest(root)).not.toBeNull();
  });

  it("同套应用数据备份已不可校验 ⇒ 换库之前就拒，库与标记都不动", () => {
    fs.mkdirSync(path.join(root, "data"), { recursive: true });
    fs.writeFileSync(path.join(root, "data", "app-settings.json"), '{"theme":"light"}');
    makeBackupAndRequest(["备份里的数据"]);
    const pending = readRestoreRequest(root);
    expect(pending?.appDataDir).toBeTruthy();
    /* 备份套被清空：校验在换库之前就拦下，库不能已经被换掉。 */
    for (const name of fs.readdirSync(
      path.join(backupDir(root), pending?.appDataDir ?? "missing"),
    )) {
      fs.rmSync(path.join(backupDir(root), pending?.appDataDir ?? "missing", name), {
        recursive: true,
        force: true,
      });
    }

    const result = applyPendingRestore(root, { databaseUrl });

    expect(result.status, JSON.stringify(result)).toBe("failed");
    if (result.status !== "failed") {
      return;
    }
    expect(result.databaseRestored).toBeUndefined();
    expect(result.reason).toContain("应用数据");
    expect(readRestoreRequest(root)).not.toBeNull();
  });
});
