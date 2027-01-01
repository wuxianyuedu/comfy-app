/**
 * cas-gc.mjs —— 内容寻址对象库（CAS）孤儿对象的巡检与手动回收。
 *
 * 资产删除只删库行，物理 blob 留在 generated/objects/sha256/<前两位>/<完整 sha256>：
 * 同一内容可能被其他资产、角色立绘或项目包共用，所以物理清理不在删除请求里做。
 * 这里给一份可手动触发的出口：
 *   - 默认**只读**：只列出孤儿对象数 / 字节数与读数，不删任何文件；
 *   - `--delete` 才删除孤儿文件（删前再核一次仍未被引用，删空的前缀目录顺手清掉）；
 *   - 保守口径：扫描 db.sqlite 全部表全部文本列里出现的 CAS 逻辑地址
 *     （`/api/generated/objects/sha256/<2hex>/<64hex>`），并纳入备份快照清单
 *     （blobs + artifacts）引用的哈希；命中即算「被引用」，拿不准的宁可漏删也不错删。
 *
 * 用法：`pnpm db:cas-gc [--json] [--delete]`
 * 退码：0 = 读到（含删完）；1 = 扫库 / 扫盘 / 删除失败；2 = 用法错或库不存在。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

import { listCasObjects, resolveCasStorageRoot } from "./backup-cas.mjs";
import { collectBackupManifestHashes } from "./backup-cleanup.mjs";
import { resolveSqlitePath } from "./db-schema-state.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");

export const CAS_OBJECTS_SEGMENTS = ["objects", "sha256"];
const CAS_URL_RE =
  /\/api\/generated\/objects\/sha256\/(?<prefix>[0-9a-f]{2})\/(?<hash>[0-9a-f]{64})/g;

const USAGE_TEXT =
  "用法：pnpm db:cas-gc [--json] [--delete]\n" +
  "  默认只读统计 CAS 孤儿对象；--delete 才真正删除孤儿文件（不删库行）。\n" +
  "  --json 输出机器可读读数。\n";

/**
 * 从任意文本里抽取 CAS 逻辑地址引用到的哈希（前两位必须与哈希前缀一致）。
 * 纯函数。
 * @param {string} text
 * @returns {string[]}
 */
export function extractCasHashes(text) {
  if (!text.includes("/objects/sha256/")) {
    return [];
  }
  /** @type {string[]} */
  const out = [];
  for (const match of text.matchAll(CAS_URL_RE)) {
    const { hash = "", prefix = "" } = match.groups ?? {};
    if (prefix !== "" && hash.startsWith(prefix)) {
      out.push(hash);
    }
  }
  return out;
}

/** 把一行里所有字符串列命中的引用哈希收进集合。 @param {Record<string, unknown> | undefined} row @param {Set<string>} out */
function collectRowHashes(row, out) {
  for (const value of Object.values(row ?? {})) {
    if (typeof value !== "string") {
      continue;
    }
    for (const hash of extractCasHashes(value)) {
      out.add(hash);
    }
  }
}


/**
 * 扫描整库，返回被引用的 CAS 哈希集合（全部表全部列，只读打开）。
 * @param {string} dbPath
 * @returns {Set<string>}
 */
export function collectReferencedHashes(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true, open: true });
  const referenced = new Set();
  try {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row["name"] ?? ""));
    for (const table of tables) {
      const rows = db.prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`).all();
      for (const row of rows) {
        collectRowHashes(row, referenced);
      }
    }
  } finally {
    db.close();
  }
  return referenced;
}

/**
 * 对比磁盘 CAS 对象与库内引用，分出孤儿对象。纯函数。
 * @param {{sha256:string,file:string,size:number}[]} objects
 * @param {Set<string>} referenced
 * @returns {{referenced:number, total:number, orphanCount:number, orphanBytes:number, orphans:{sha256:string,file:string,size:number}[]}}
 */
export function planCasGc(objects, referenced) {
  const orphans = [];
  let referencedOnDisk = 0;
  for (const object of objects) {
    if (referenced.has(object.sha256)) {
      referencedOnDisk += 1;
      continue;
    }
    orphans.push({ file: object.file, sha256: object.sha256, size: object.size });
  }
  const orphanBytes = orphans.reduce((sum, item) => sum + item.size, 0);
  return {
    orphanBytes,
    orphanCount: orphans.length,
    orphans,
    referenced: referencedOnDisk,
    total: objects.length,
  };
}

/**
 * 删除孤儿对象；删除每个文件前再按最新引用集复核一次（防扫描后新入库被误删）。
 * @param {{file:string, sha256:string}[]} orphans
 * @param {Set<string>} referenced
 * @returns {{deleted:number, freedBytes:number, skipped:number, failed:{file:string,error:string}[]}}
 */
export function deleteOrphans(orphans, referenced) {
  let deleted = 0;
  let freedBytes = 0;
  let skipped = 0;
  /** @type {{file:string,error:string}[]} */
  const failed = [];
  for (const orphan of orphans) {
    if (referenced.has(orphan.sha256)) {
      skipped += 1;
      continue;
    }
    try {
      const stat = fs.statSync(orphan.file);
      fs.rmSync(orphan.file, { force: true });
      deleted += 1;
      freedBytes += stat.size;
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        skipped += 1;
        continue;
      }
      failed.push({
        error: error instanceof Error ? error.message : String(error),
        file: orphan.file,
      });
    }
  }
  return { deleted, failed, freedBytes, skipped };
}

/**
 * 参数面校验（纯函数）：返回要拒绝的用法错，`null` = 放行。
 * @param {string[]} argv
 * @returns {{code:number, message:string} | null}
 */
export function usageReject(argv) {
  const unknown = argv.filter((arg) => arg !== "--json" && arg !== "--delete" && arg !== "--help");
  if (unknown.length > 0) {
    return { code: 2, message: `未知参数：${unknown.join(" ")}\n${USAGE_TEXT}` };
  }
  return null;
}

/**
 * @typedef {{ ok: true, code: number, dbPath: string, objectsRoot: string, total: number, referenced: number, referencedTotalInDb: number, orphanCount: number, orphanBytes: number, orphans: {sha256:string,file:string,size:number}[], deleteRequested: boolean, deleted: number, freedBytes: number, skipped: number, failed: {file:string,error:string}[], manifestCount: number, storageCasDirPresent: boolean }} CasGcResult
 * @typedef {{ ok: false, code: number, reason: string }} CasGcFailure
 */

/**
 * 收集 CAS GC 的引用面：DB 文本里的 CAS 逻辑地址 + 备份快照清单引用的哈希。
 * 备份清单不可读时失败返回（保守：拿不准的宁可漏删也不错删）。
 * @param {string} root
 * @param {string} dbPath
 * @returns {{ok:true, referenced:Set<string>} | {ok:false, reason:string}}
 */
export function collectGcReferencedHashes(root, dbPath) {
  let referenced;
  try {
    referenced = collectReferencedHashes(dbPath);
  } catch (error) {
    return {
      ok: false,
      reason: `扫描数据库引用失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  const manifestRefs = collectBackupManifestHashes(root);
  if (!manifestRefs.ok) {
    return { ok: false, reason: `扫描备份清单引用失败：${manifestRefs.reason}` };
  }
  for (const hash of manifestRefs.referenced) {
    referenced.add(hash);
  }
  return { ok: true, referenced };
}

/**
 * 执行一次巡检 / 回收。失败返回 `{ok:false, reason, code}`。
 * @param {{root?: string, deleteOrphanFiles?: boolean, env?: Record<string, string | undefined>}} [options]
 * @returns {CasGcResult | CasGcFailure}
 */
export function runCasGc(options = {}) {
  const root = options.root ?? ROOT;
  const env = options.env ?? process.env;
  const dbPath = resolveSqlitePath(root, env["DATABASE_URL"]);
  if (!fs.existsSync(dbPath)) {
    return { code: 2, ok: false, reason: `库文件不存在：${dbPath}` };
  }
  const storage = resolveCasStorageRoot(root, { env });
  if (!storage.ok) {
    return { code: 1, ok: false, reason: storage.reason };
  }
  const objectsRoot = storage.objectsRoot;
  const refs = collectGcReferencedHashes(root, dbPath);
  if (!refs.ok) {
    return { code: 1, ok: false, reason: refs.reason };
  }
  const referenced = refs.referenced;
  const objects = listCasObjects(objectsRoot);
  const plan = planCasGc(objects, referenced);
  /** @type {CasGcResult} */
  const result = {
    code: 0,
    dbPath: path.resolve(dbPath),
    deleteRequested: options.deleteOrphanFiles === true,
    deleted: 0,
    failed: /** @type {{file:string,error:string}[]} */ ([]),
    freedBytes: 0,
    objectsRoot,
    ok: true,
    orphanBytes: plan.orphanBytes,
    orphanCount: plan.orphanCount,
    orphans: plan.orphans,
    referenced: plan.referenced,
    referencedTotalInDb: referenced.size,
    skipped: 0,
    storageCasDirPresent: storage.casDirPresent,
    total: plan.total,
  };
  if (options.deleteOrphanFiles === true && plan.orphans.length > 0) {
    /* 删除前重扫一次引用面，避免扫描与删除之间新入库的资产被误删。 */
    const latest = collectGcReferencedHashes(root, dbPath);
    if (!latest.ok) {
      return { code: 1, ok: false, reason: latest.reason };
    }
    const deleted = deleteOrphans(plan.orphans, latest.referenced);
    result.deleted = deleted.deleted;
    result.failed = deleted.failed;
    result.freedBytes = deleted.freedBytes;
    result.skipped = deleted.skipped;
    result.code = deleted.failed.length > 0 ? 1 : 0;
  }
  return result;
}

/** @param {string[]} argv */
function main(argv) {
  if (argv.includes("--help")) {
    writeStdout(USAGE_TEXT);
    return 0;
  }
  const reject = usageReject(argv);
  if (reject) {
    process.stderr.write(reject.message);
    return reject.code;
  }
  const json = argv.includes("--json");
  const result = runCasGc({ deleteOrphanFiles: argv.includes("--delete") });
  if (!result.ok) {
    process.stderr.write(`[db:cas-gc] ${result.reason}\n`);
    return result.code;
  }
  if (json) {
    const { ok: _ok, code: _code, ...payload } = result;
    writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
    return result.code;
  }
  const emptyKind =
    result.total === 0
      ? result.storageCasDirPresent
        ? "（CAS 目录存在，但当前没有对象）"
        : "（CAS 目录尚未建立，真空）"
      : "";
  writeStdout(`[db:cas-gc] 对象库：${result.objectsRoot} · 库：${result.dbPath}\n`);
  writeStdout(
    `[db:cas-gc] 磁盘对象 ${result.total} 个${emptyKind} · 被引用（在盘）${result.referenced} 个 · 引用哈希 ${result.referencedTotalInDb} 个 · 孤儿 ${result.orphanCount} 个 / ${result.orphanBytes} 字节\n`,
  );
  if (result.deleteRequested) {
    writeStdout(
      `[db:cas-gc] 已删除 ${result.deleted} 个（释放 ${result.freedBytes} 字节）· 跳过 ${result.skipped} 个 · 失败 ${result.failed.length} 个\n`,
    );
    for (const item of result.failed) {
      process.stderr.write(`  失败：${item.file}（${item.error}）\n`);
    }
  } else if (result.orphanCount > 0) {
    writeStdout("[db:cas-gc] 当前为只读巡检；确认后加 --delete 才删除上述孤儿文件。\n");
  }
  for (const orphan of result.orphans.slice(0, 20)) {
    writeStdout(`  孤儿：${orphan.sha256} · ${orphan.size} 字节\n`);
  }
  if (result.orphans.length > 20) {
    writeStdout(`  …另有 ${result.orphans.length - 20} 个孤儿\n`);
  }
  return result.code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
