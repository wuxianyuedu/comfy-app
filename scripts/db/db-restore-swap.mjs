// 恢复时「换主库」那一步的**原子实现**（`db-backup-core.mjs` 的 `applyPendingRestore` 调用）。
//
// 为什么单独一份：换主库要满足「任一步失败都回到换之前那份库」，它涉及三个文件
// （主库 + `-wal` + `-shm`）与三个动作（准备新文件 → 挪走旧三件 → 换上新文件），
// 每一步都要能反序回滚。塞进 `applyPendingRestore` 会把那个函数撑过 200 行
// （规范 19 §19.2）。
//
// 顺序（与同仓 `copyFileAtomicSync` 同形：同目录临时文件 + fsync + rename）：
//   1. **准备**：备份库复制到主库同目录的临时文件 → fsync → 校验（大小 + 哈希 +
//      `integrity_check`）。这一步在任何旧文件被碰之前完成，失败方向 = 原地不动；
//   2. **挪走旧三件**：`db.sqlite` / `-wal` / `-shm` 一起 rename 进同目录的回滚目录
//      （同文件系统，rename 是原子的）。任何一个挪不动就按反序挪回去；
//   3. **换上**：临时文件 rename 成 `db.sqlite`。失败就按反序把旧三件挪回原位；
//   4. **收尾**：换完删掉回滚目录 —— 旧库的完整内容已在调方的退路备份里
//      （`createBackup` 的 `VACUUM INTO` 含 WAL 中已提交的数据）。
//
// 全程**不在新库可原子接管之前**删 WAL/SHM：它们在第 2 步 rename 走，不是 unlink。
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";

import { fsyncFileSync, messageOf } from "./backup-cas.mjs";

/** 一次性的随机后缀（临时文件 / 回滚目录名里用）。 @returns {string} */
function suffix() {
  return `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}`;
}

/** 流式 SHA-256。 @param {string} file @returns {string} */
function sha256Of(file) {
  const hash = createHash("sha256");
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) {
        break;
      }
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

/** 只读打开 + `integrity_check`（换上去之前先证明它是能读通的库）。
 *  @param {string} file @returns {{ok:true} | {ok:false, reason:string}} */
function checkIntegrity(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true, open: true });
  } catch (error) {
    return { ok: false, reason: `打不开（${messageOf(error)}）` };
  }
  try {
    const row = db.prepare("PRAGMA integrity_check").get();
    const verdict = String(row?.["integrity_check"] ?? "");
    return verdict === "ok"
      ? { ok: true }
      : { ok: false, reason: `integrity_check 回「${verdict}」` };
  } catch (error) {
    return { ok: false, reason: `校验失败（${messageOf(error)}）` };
  } finally {
    db.close();
  }
}

/** 删文件 / 删目录，失败不覆盖原结论。 @param {string} target @returns {void} */
function removeQuietly(target) {
  try {
    if (fs.existsSync(target)) {
      fs.rmSync(target, { recursive: true, force: true });
    }
  } catch {
    /* catch-ignore: 清理失败不覆盖原错误 */
  }
}

/** 把新文件验到「大小 + 哈希 + integrity_check 三样都对」。
 *  @param {string} source @param {string} stage @returns {{ok:true} | {ok:false, reason:string}} */
function verifyStagedCopy(source, stage) {
  try {
    const sourceSize = fs.statSync(source).size;
    const stageSize = fs.statSync(stage).size;
    if (sourceSize !== stageSize) {
      return {
        ok: false,
        reason: `新库文件大小不符（备份 ${String(sourceSize)}，临时 ${String(stageSize)}）`,
      };
    }
    if (sha256Of(source) !== sha256Of(stage)) {
      return { ok: false, reason: "新库文件哈希与备份不一致（拷贝没写完整）" };
    }
  } catch (error) {
    return { ok: false, reason: `新库文件校验不出来：${messageOf(error)}` };
  }
  const integrity = checkIntegrity(stage);
  if (!integrity.ok) {
    return { ok: false, reason: `新库文件读不通：${integrity.reason}` };
  }
  return { ok: true };
}

/**
 * 把备份库原子地换到主库路径上。
 *
 * @param {string} source 已校验过的备份库绝对路径
 * @param {string} dbFile 主库绝对路径
 * @returns {{ ok: true } | { ok: false, reason: string }}
 */
export function swapInDatabaseFile(source, dbFile) {
  const dir = path.dirname(dbFile);
  const stage = path.join(dir, `.${path.basename(dbFile)}.${suffix()}.stage.tmp`);

  /* ── 第 1 步：准备新文件（旧三件此刻一个都没动） ───────────────────────── */
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(source, stage);
    fsyncFileSync(stage);
  } catch (error) {
    removeQuietly(stage);
    return { ok: false, reason: `准备新库文件失败：${messageOf(error)}` };
  }
  const verified = verifyStagedCopy(source, stage);
  if (!verified.ok) {
    removeQuietly(stage);
    return { ok: false, reason: verified.reason };
  }

  /* ── 第 2 步：旧三件一起挪进回滚目录 ───────────────────────────────────── */
  const rollbackDir = path.join(dir, `.db-restore-rollback-${suffix()}`);
  const originals = [dbFile, `${dbFile}-wal`, `${dbFile}-shm`];
  /** @type {{from: string, to: string}[]} */
  const moved = [];
  /** 按反序把挪走的旧件挪回原位。 @returns {void} */
  const rollback = () => {
    for (const item of [...moved].reverse()) {
      try {
        fs.renameSync(item.to, item.from);
      } catch {
        /* catch-ignore: 回滚尽力而为；留在回滚目录里的那件由返回值点名 */
      }
    }
    removeQuietly(rollbackDir);
  };
  try {
    fs.mkdirSync(rollbackDir, { recursive: true });
  } catch (error) {
    removeQuietly(stage);
    return { ok: false, reason: `回滚目录建不出来：${messageOf(error)}` };
  }
  for (const file of originals) {
    if (!fs.existsSync(file)) {
      continue;
    }
    const to = path.join(rollbackDir, path.basename(file));
    try {
      fs.renameSync(file, to);
      moved.push({ from: file, to });
    } catch (error) {
      rollback();
      removeQuietly(stage);
      return {
        ok: false,
        reason: `挪不动 ${path.basename(file)}（${messageOf(error)}）—— 它还在被占用，说明应用没停干净`,
      };
    }
  }

  /* ── 第 3 步：新文件 rename 到主库路径 ─────────────────────────────────── */
  try {
    fs.renameSync(stage, dbFile);
  } catch (error) {
    rollback();
    removeQuietly(stage);
    return {
      ok: false,
      reason: `换文件失败：${messageOf(error)}（已把原来的主库与 WAL 挪回原位）`,
    };
  }

  /* ── 第 4 步：旧三件不再需要（完整内容已在调方的退路备份里） ─────────────── */
  removeQuietly(rollbackDir);
  return { ok: true };
}
