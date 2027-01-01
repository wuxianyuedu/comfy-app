/* sequential-await: 多检出实例逐个探活（先读进程表 / 端口表，再逐检试点探），顺序才是读数语义 */
/**
 * dev 实例总览与孤儿清理的**判定层**（`pnpm dev:status` / `pnpm dev:clean` 共用）。
 *
 * ## 它回答的那一问
 *
 * 「这台机器上的各个检出，现在跑着哪些开发实例、占着哪些端口、各吃多少内存、还有没有
 * 连接、哪个是挂了一夜没人管的孤儿。」此前四个入口各看一块：`status:checkout` 只看本检出、
 * `inspect:runtime` 只探本检出解析出来的端口族、`ship --status` 只管自己那一次 ship、
 * `doctor` 与运行期无关 —— 跨分支的孤儿（next 占 5 GB 挂一夜）谁都看不见。
 *
 * ## 三个判据都转调既有实现，不另立第二套
 *
 *   · **进程表 / 监听表 / 连接数** —— `launcher-core/proc-inventory.mjs` 的 `processTable()` /
 *     `listeningPortMap()` / `establishedConnectionsOnPort()`（平台机制同一族）；
 *   · **归属** —— `launcher-core/port-collision.mjs` 的 `classifyForeignPortOccupant()` /
 *     `isAppDevServerCmdline()`，以及 `port-reap.mjs` 的 `cmdlineBelongsToRoot()`：只认
 *     命令行落在某个检出根内、且跑的是本仓库应用服务的进程；
 *   · **回收** —— 一律转 `dev-instances-clean.mjs` → `kill-process-tree`（硬规则 3 的唯一出口）。
 *
 * ## 三态（与 `doctor` / `agent:index` 逐条对齐）
 *
 * 探测命令起不来时**不**落「没有实例」（那正是 fail-open），而是抛
 * `ProbeUnavailableError` 由 CLI 转成退 2；单条记录读不懂就跳过并计数，不让整份读数消失。
 */
import process from "node:process";

import { resolveAppPort } from "../app-port.mjs";
import {
  HEARTBEAT_STALE_MS,
  ORPHAN_GRACE_MS,
  buildInstanceRecord,
  clearInstanceRecord,
  instanceRecordPath,
  isOrphanRecord,
  isPidAlive,
  isRecordOwnerAlive,
  normalizeInstanceRoot,
  planOrphanTargets,
  readInstanceRecords,
  registryDir,
  touchInstanceRecord,
} from "../dev-launcher-session.mjs";
import { isAppInstanceCmdline } from "./port-collision.mjs";
import { readGitHead } from "./run-parts.mjs";
import { scanPorts } from "./port-reap.mjs";
import { establishedConnectionsOnPort, listeningPortMap } from "./proc-inventory.mjs";
import { processTable } from "./procs.mjs";

/* 注册表本体的实现住在 `dev-launcher-session.mjs`（会话锚点的同一份文件：写锚点即镜像
 * 一条记录，两条读数同源同频；也避免把 `dev-launcher` 的静态 import 闭包再撑大——
 * 闭包里的模块要在产物白名单里逐个登记，而那两个文件已顶在行数基线上）。这里原样
 * 再导出，让 `dev:status` / `dev:clean` 与本模块的消费方只面对一个入口。 */
export {
  HEARTBEAT_STALE_MS,
  ORPHAN_GRACE_MS,
  buildInstanceRecord,
  clearInstanceRecord,
  instanceRecordPath,
  isOrphanRecord,
  isRecordOwnerAlive,
  planOrphanTargets,
  readInstanceRecords,
  registryDir,
  touchInstanceRecord,
};

/** 进程归属档位（`own` = 本机任一在册检出；`foreign` = 别的程序）。
 *  @typedef {"own" | "foreign"} ProcessOwner */
/** 一个进程一行读数。
 *  @typedef {{ pid: number, ppid: number, rssBytes: number, root: string | null, port: number | null, cmdline: string }} ProcessReading */
/** 一个检出的实例读数。
 *  @typedef {{ root: string, branch: string | null, commit: string | null, appPort: number | null,
 *              registered: boolean, ownerAlive: boolean, orphan: boolean, stale: boolean,
 *              startedAt: string, heartbeatAgeMs: number | null, pids: number[], processes: ProcessReading[],
 *              rssBytes: number, connections: number | null, notes: string[] }} InstanceReading */
/** 一次总览的完整读数。
 *  @typedef {{ instances: InstanceReading[], processes: ProcessReading[], generatedAt: number }} InstancesReading */

/**
 * 把一份进程表按「命令行落在哪个检出根内」归到检出名下（纯函数，用例直接喂形状）。
 *
 * 归属判据复用 `isAppInstanceCmdline`（路径边界 + 应用进程形态，编排器与
 * dev / start / next 服务都算，纯查询或编辑类进程不算），因此
 * `…-branch3-old` 的命令行不会被算成 `…-branch3` 的，带检出路径的 `rg.exe` 也不会。
 * @param {Array<{ pid: number, ppid: number, rssBytes: number, cmdline: string }>} table
 * @param {string[]} roots 参与归并的检出根（在册记录 + 当前检出 + 手工 dev 里反查到的根）
 * @returns {{ owned: ProcessReading[], leftover: ProcessReading[] }} leftover = 不属于任何在册检出的进程
 */
export function attributeProcesses(table, roots) {
  const normalized = roots.map((root) => ({ root, key: normalizeInstanceRoot(root) }));
  /** @type {ProcessReading[]} */
  const owned = [];
  /** @type {ProcessReading[]} */
  const leftover = [];
  for (const row of table) {
    const hit = normalized.find(({ root }) => isAppInstanceCmdline(row.cmdline, root));
    if (!hit) {
      continue;
    }
    owned.push({
      pid: row.pid,
      ppid: row.ppid,
      rssBytes: row.rssBytes,
      root: hit.root,
      port: null,
      cmdline: row.cmdline,
    });
  }
  return { owned, leftover };
}

/**
 * 从进程命令行里反查「这是哪个检出」——手工 `pnpm dev` / 裸 `next dev` 没有注册表记录时
 * 靠它认领。返回归一化前的原始根（保留大小写，给人看）；认不出返回 null。
 *
 * @param {string} cmdline
 * @returns {string | null}
 */
export function rootFromCmdline(cmdline) {
  const text = cmdline.replaceAll("\\", "/");
  const script =
    /(?<root>\/[^"'\s]*?|\b[a-z]:\/[^"'\s]*?)\/scripts\/(?:dev|start)\.mjs(?=$|[\s"'])/i.exec(text);
  if (script?.groups?.["root"]) {
    return script.groups["root"];
  }
  const nextBin =
    /(?<root>\/[^"'\s]*?|\b[a-z]:\/[^"'\s]*?)\/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?next\//i.exec(
      text,
    );
  return nextBin?.groups?.["root"] ?? null;
}

/**
 * 根集合的「手工认领」补充：从进程表里捡出那些命令行举得出检出根、且跑的是应用服务的
 * 进程 —— 它们的根如果不在在册记录里（没走编排器 / 注册表被删 / 记录过期），补进来，
 * 否则它们在总览里根本不出现（「看不见」恰是这张清单要治的病）。
 *
 * @param {Array<{ pid: number, ppid: number, rssBytes: number, cmdline: string }>} table
 * @param {string[]} knownRoots
 * @returns {string[]} 全部根（在册的 + 手工认领的，去重）
 */
export function discoverRoots(table, knownRoots) {
  const seen = new Set(knownRoots.map(normalizeInstanceRoot));
  /** @type {string[]} */
  const out = [...knownRoots];
  for (const row of table) {
    const root = rootFromCmdline(row.cmdline);
    if (!root) {
      continue;
    }
    const key = normalizeInstanceRoot(root);
    if (seen.has(key)) {
      continue;
    }
    // 只认「跑的是本仓库应用服务」的那一类 —— 裸 next bin 未必是本仓，用脚本自证更稳。
    if (!isAppInstanceCmdline(row.cmdline, root)) {
      continue;
    }
    seen.add(key);
    out.push(root);
  }
  return out;
}

/**
 * 一条实例的进程归并：命令行落在该根内、且属于本检出应用进程形态的进程；端口只作
 * 展示字段，不参与归属。
 * @param {Array<{ pid: number, ppid: number, rssBytes: number, cmdline: string }>} table
 * @param {Map<number, number[]>} listening 监听 PID → 端口表
 * @param {string} root
 * @returns {ProcessReading[]}
 */
export function processesOfRoot(table, listening, root) {
  /** @type {ProcessReading[]} */
  const out = [];
  for (const row of table) {
    if (!isAppInstanceCmdline(row.cmdline, root)) {
      continue;
    }
    const ports = listening.get(row.pid) ?? [];
    out.push({
      pid: row.pid,
      ppid: row.ppid,
      rssBytes: row.rssBytes,
      root,
      port: ports[0] ?? null,
      cmdline: row.cmdline,
    });
  }
  return out.sort((a, b) => a.pid - b.pid);
}

/**
 * 把「注册表记录 + 进程表 + 监听表」归并成每个检出一份实例读数（纯判定，不碰 IO 之外的别的）。
 *
 * @param {object} input
 * @param {string | undefined} [input.root] 当前检出根（总会出现在清单里，即便没在跑）
 * @param {Array<{ file?: string, record: import("../dev-launcher-session.mjs").InstanceRecord }>} input.records
 * @param {Array<{ pid: number, ppid: number, rssBytes: number, cmdline: string }>} input.table
 * @param {Map<number, number[]>} input.listening
 * @param {(root: string) => number} [input.resolvePort] 端口解析（默认 `resolveAppPort`）
 * @param {(pid: number) => boolean} [input.isAlive] 存活判据（默认 `isPidAlive`）
 * @param {(root: string) => { branch: string | null, commit: string | null }} [input.readHead]
 *   该检出自身的 git HEAD 读法（默认 `readGitHead`：与编排器写注册表记录时同一份）
 * @param {number} [input.now]
 * @param {number} [input.graceMs]
 * @returns {InstancesReading}
 */
export function buildInstancesReading({
  root,
  records,
  table,
  listening,
  resolvePort = resolveAppPort,
  isAlive = isPidAlive,
  readHead = readGitHead,
  now = Date.now(),
  graceMs = ORPHAN_GRACE_MS,
}) {
  const recordByRoot = new Map();
  for (const item of records) {
    recordByRoot.set(normalizeInstanceRoot(item.record.root), item.record);
  }
  const knownRoots = records.map(({ record }) => record.root);
  const roots = discoverRoots(table, root === undefined ? knownRoots : [root, ...knownRoots]);
  // 当前检出若已在在册集合里，不重复列
  /** @type {InstanceReading[]} */
  const instances = [];
  const seen = new Set();
  for (const r of roots) {
    const key = normalizeInstanceRoot(r);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const record = recordByRoot.get(key) ?? null;
    const head = headOf(record, r, readHead);
    const processes = processesOfRoot(table, listening, r);
    const fallbackPort = resolvePortSafe(resolvePort, r);
    const appPort =
      record?.app_port ?? processes.find((p) => p.port !== null)?.port ?? fallbackPort;
    const ownerAlive = record ? isAlive(record.launcher_pid) : false;
    const stale = record ? now - record.updated_at > HEARTBEAT_STALE_MS : false;
    instances.push({
      root: record?.root ?? r,
      branch: head.branch,
      commit: head.commit,
      appPort,
      registered: record !== null,
      ownerAlive,
      orphan: record ? isOrphanRecord(record, { now, graceMs, isAlive }) : false,
      stale,
      startedAt: record?.started_at ?? "",
      heartbeatAgeMs: record && record.updated_at > 0 ? now - record.updated_at : null,
      pids: processes.map((p) => p.pid),
      processes,
      rssBytes: processes.reduce((sum, p) => sum + p.rssBytes, 0),
      connections: null,
      notes: [],
    });
  }
  return { instances, processes: attributeProcesses(table, roots).owned, generatedAt: now };
}

/**
 * 一条实例的分支 / commit：注册表记录优先；**记录缺席时读该检出自身的 git HEAD**。
 *
 * 记录只有走过编排器启动的那一份才写 —— 未运行的本检出、手工 `pnpm dev` / 裸
 * `next dev` 起的实例都没有记录，照旧只认记录就会把它们一律念成「游离/未知分支」，
 * 而这张清单存在的意义恰恰是分辨并行检出（branch5 / branch6 谁占着几 GB）。
 * 读 `HEAD` 的仍是编排器写记录时用的那一份（`readGitHead`，不另立第二套读法）。
 *
 * @param {import("../dev-launcher-session.mjs").InstanceRecord | null} record
 * @param {string} root
 * @param {(root: string) => { branch: string | null, commit: string | null }} readHead
 * @returns {{ branch: string | null, commit: string | null }}
 */
function headOf(record, root, readHead) {
  if (record && record.branch !== null) {
    return { branch: record.branch, commit: record.commit };
  }
  const head = readHeadSafe(readHead, root);
  return {
    branch: record?.branch ?? head.branch ?? null,
    commit: record?.commit ?? head.commit ?? null,
  };
}

/**
 * 读 HEAD 失败（不是 git 检出 / git 不可用 / 检出不在了）不带走整份读数，
 * 回退成未知 —— 打印层据此念「游离/未知分支」。
 * @param {(root: string) => { branch: string | null, commit: string | null }} readHead
 * @param {string} root
 * @returns {{ branch: string | null, commit: string | null }}
 */
function readHeadSafe(readHead, root) {
  try {
    return readHead(root);
  } catch {
    return { branch: null, commit: null };
  }
}

/**
 * 端口解析失败不带走整份读数（解析器对非常规根可能抛）。
 * @param {(root: string) => number} resolvePort
 * @param {string} root
 * @returns {number | null}
 */
function resolvePortSafe(resolvePort, root) {
  try {
    return resolvePort(root);
  } catch {
    return null;
  }
}

/**
 * 补上「有没有连接」的现场读数（每实例取它的端口，探测失败落 null = 没量到）。
 * @param {InstanceReading[]} instances
 * @param {(port: number) => Promise<number>} [probe] 默认 `establishedConnectionsOnPort`
 * @returns {Promise<InstanceReading[]>}
 */
export async function withConnectionCounts(instances, probe = establishedConnectionsOnPort) {
  for (const instance of instances) {
    const port = instance.appPort;
    if (typeof port !== "number") {
      continue;
    }
    try {
      instance.connections = await probe(port);
    } catch {
      instance.connections = null;
      instance.notes.push("连接数没量到（探测命令没跑起来）");
    }
  }
  return instances;
}

/**
 * 一次总览：读注册表 → 读进程表 / 监听表 → 归并 → 补连接数。
 *
 * 探测失败**原样抛** `ProbeUnavailableError`（调用方转退 2），不吞成空表 ——
 * 「没量到」与「一个实例都没有」是两种读数。
 *
 * @param {{ root?: string, env?: Record<string, string | undefined>, now?: number,
 *           readRecords?: typeof readInstanceRecords, table?: typeof processTable,
 *           listening?: typeof listeningPortMap,
 *           connections?: typeof establishedConnectionsOnPort }} [options]
 * @returns {Promise<InstancesReading>}
 */
export async function inspectInstances({
  root,
  env = process.env,
  now = Date.now(),
  readRecords = readInstanceRecords,
  table = processTable,
  listening = listeningPortMap,
  connections = establishedConnectionsOnPort,
} = {}) {
  const records = readRecords({ env });
  const rows = await table();
  const ports = await listening();
  const reading = buildInstancesReading({
    root,
    records,
    table: rows,
    listening: ports,
    now,
  });
  await withConnectionCounts(reading.instances, connections);
  return reading;
}

/**
 * 从命令行的回调中判「这条命令是不是本检出的应用服务」——给 `orphanCandidates`
 * 与回收前的归属复核复用。
 * @param {ProcessReading} proc
 * @returns {boolean}
 */
export function isApplicationProcess(proc) {
  return toAppCheck(proc.cmdline, proc.root ?? "");
}

/** @param {string} cmdline @param {string} root @returns {boolean} */
function toAppCheck(cmdline, root) {
  if (!root) {
    return false;
  }
  return isAppInstanceCmdline(cmdline, root);
}

/** 实例读数里「扫到的端口族」：主端口 + 顺延位（供 `--json` 的稳定形状）。
 *  @param {number | null} port @returns {number[]} */
export function portFamily(port) {
  if (typeof port !== "number" || !Number.isInteger(port) || port <= 0) {
    return [];
  }
  return scanPorts(port);
}
