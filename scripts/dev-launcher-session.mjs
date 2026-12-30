#!/usr/bin/env node
// 启动会话的**落盘锚点**（跨平台启动编排与回收共用，单一事实源）。
//
// 为什么要有它：`.ps1` 版编排器的「回收」依赖两层口头约定——Windows 的
// `Job Object`（KILL_ON_JOB_CLOSE）+ `taskkill /T`，POSIX 没有 Job Object，
// 只能靠**自己写下的 PID 文件**在崩溃/被 SIGKILL 后仍能善后。没有这份锚点，
// 孤儿进程会继续占着端口与日志文件（AGENTS 硬规则 3 禁止的形态），而且下次启动
// 根本不知道要回收谁。
//
// 文件布局（与 §4 日志布局同分区，不引入新的固定名日志）：
//   run/launch-status.json —— 进度快照，启动页/壳读它（契约见 §9.4）
//   run/launcher-session.json —— 本次会话：launcher pid + 它拉起的子进程 pid
//   run/launcher-heartbeat.txt —— 心跳毫秒时间戳，用于判「上一位 launcher 还活着吗」
//
// 心跳判据（而不是「PID 是否存在」）的理由：PID 会被系统复用，单看「这个号还
// 在不在」会把自己的另一份实例误判成孤儿。心跳超过阈值没更新 = 上一位已经死了。

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { resolveAppDataDir } from "./launcher-core/app-data-dir.mjs";
import { readGitHead } from "./launcher-core/run-parts.mjs";
import { writeJson } from "./launcher-core/run.mjs";

/**
 * 启动会话的持久化形状（`run/launcher-session.json`）。
 * @typedef {object} LauncherSession
 * @property {number} launcher_pid 持有会话的编排器 PID
 * @property {number[]} child_pids 它拉起的子进程（回收对象）
 * @property {number} app_port 本次使用的端口
 * @property {string} mode 启动模式：web / tauri / prebuilt
 * @property {string} started_at ISO 时间戳
 */

/** 心跳超过该毫秒数未更新，即判定上一位 launcher 已死（孤儿检测阈值）。 */
export const HEARTBEAT_STALE_MS = 30_000;

/** 会话运行时目录（run/，被 .gitignore 忽略）。
 * @param {string} root @returns {string} */
export function runDir(root) {
  return path.join(root, "run");
}

/** @param {string} root @returns {string} */
export function sessionFilePath(root) {
  return path.join(runDir(root), "launcher-session.json");
}

/** @param {string} root @returns {string} */
export function heartbeatFilePath(root) {
  return path.join(runDir(root), "launcher-heartbeat.txt");
}

/** @param {string} root @returns {string} */
export function statusFilePath(root) {
  return path.join(runDir(root), "launch-status.json");
}

/** @param {string} root */
function ensureRunDir(root) {
  try {
    fs.mkdirSync(runDir(root), { recursive: true });
  } catch {
    /* 落盘失败不影响启动本身，由调用方的日志与失败出口兜底 */
  }
}

/** 进程是否还活着（POSIX 用 signal 0 探测，Windows 用 tasklist 由调用方另判）。
 * @param {number} pid @returns {boolean} */
export function isPidAlive(pid) {
  if (!pid || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM：进程存在但没权限发信号 —— 仍算活着。
    return (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "string" &&
      error.code === "EPERM"
    );
  }
}

/** 读上一位 launcher 留下的会话（不存在 / 损坏一律返回 null）。
 * @param {string} root @returns {LauncherSession | null} */
export function readSession(root) {
  try {
    const raw = fs.readFileSync(sessionFilePath(root), "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** 写本次会话（原子写 + rename 短暂重试，复用 `launcher-core/run.mjs` 的
 *  `writeJson` —— ISSUE #3836）：原先这里只有「pid 后缀临时文件 + 一次性
 *  rename」，Windows 上目标正被对方 rename 的瞬间会 EPERM / EBUSY，失败被
 *  静默吞掉，会话锚点停留在旧内容，下次启动的孤儿回收据此漏收 / 误判。
 *  两处本是同一件事（§12.12），不再各留一份会漂的实现。
 * @param {string} root @param {LauncherSession} session @returns {string} 写入路径 */
export function writeSession(root, session) {
  ensureRunDir(root);
  const target = sessionFilePath(root);
  try {
    writeJson(target, session);
  } catch {
    /* 见 ensureRunDir 注释 */
  }
  /* 落盘的同时镜像一份到跨检出注册表（`dev:status` / `dev:clean` 的读数来源）；
   * 失败静默 —— 观测面不是启动的前提。 */
  mirrorInstanceRecord(root, session);
  return target;
}

/**
 * 原子占坑（ISSUE #4345）：并发启动的互斥锚点。
 *
 * 两个编排器同时启动时，靠「先原子创建会话锚点」决出唯一进入者：`wx` 独占创建
 * 在同一路径上只有一个进程能成功，后到者拿到 `exists`，由调用方报
 * 「已有实例在跑」并退出 —— 否则两份编排都会继续 spawn dev server，后到者的
 * Next 在端口被占时静默顺延 +1，而它的就绪探测打的是原端口，「就绪」结论被
 * 先到者的服务冒领（两份编排日志 / 会话锚点指向不同进程）。
 *
 * 返回值三态：
 *   · `"claimed"` —— 占到（锚点已写、心跳已触）。起服务后的补齐（child_pids 等）
 *     仍走 `writeSession` 的覆盖写，与本函数不冲突。
 *   · `"exists"` —— 锚点已存在（并发下另一位先到，或上一位的锚点还在）。
 *     「上一位是否还活着」由调用方用 `isSessionOwnerAlive` 另判，本函数不判。
 *   · `"unavailable"` —— 落盘失败（权限 / IO）。会话锚点历来是尽力而为档
 *     （`writeSession` 同样吞错），互斥在坏盘环境下退化为不设防，但不阻断启动。
 *
 * @param {string} root
 * @param {LauncherSession} session
 * @param {number} [now] 心跳时间戳（测试注入用）
 * @returns {"claimed" | "exists" | "unavailable"}
 */
export function claimSession(root, session, now = Date.now()) {
  ensureRunDir(root);
  try {
    const fd = fs.openSync(sessionFilePath(root), "wx");
    try {
      fs.writeFileSync(fd, `${JSON.stringify(session, null, 2)}\n`, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? /** @type {{code?: unknown}} */ (error).code
        : null;
    return code === "EEXIST" ? "exists" : "unavailable";
  }
  touchHeartbeat(root, now);
  return "claimed";
}

/** 更新心跳（有它才谈得上「上一位是否已死」）。
 * @param {string} root @param {number} [at] */
export function touchHeartbeat(root, at = Date.now()) {
  ensureRunDir(root);
  try {
    fs.writeFileSync(heartbeatFilePath(root), String(at), "utf8");
  } catch {
    /* 见 ensureRunDir 注释 */
  }
  /* 注册表心跳跟着一起走（两条读数同源同频，免得一处停了另一处看不出）。 */
  touchInstanceRecord(root, { now: at });
}

/** 读心跳时间戳；缺失 / 损坏返回 null。
 * @param {string} root @returns {number | null} */
export function readHeartbeat(root) {
  try {
    const value = Number.parseInt(fs.readFileSync(heartbeatFilePath(root), "utf8").trim(), 10);
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * 上一位 launcher 是否还在（心跳新鲜 **且** 它的 PID 还活着）。
 *
 * 两条都要：心跳新但进程已死（写完心跳立刻被杀）也算死；进程活但心跳陈旧
 * （卡死 / 被 SIGSTOP）也算死——后者正是需要回收的场景。
 * @param {string} root @param {number} [now] @returns {boolean}
 */
export function isSessionOwnerAlive(root, now = Date.now()) {
  const session = readSession(root);
  if (!session) {
    return false;
  }
  const beat = readHeartbeat(root);
  if (beat === null || now - beat > HEARTBEAT_STALE_MS) {
    return false;
  }
  return isPidAlive(Number(session.launcher_pid));
}

/** 清理会话锚点（正常收尾时调用；崩溃时留下的那份正是下次启动的回收线索）。
 * @param {string} root */
export function clearSession(root) {
  for (const file of [sessionFilePath(root), heartbeatFilePath(root)]) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      /* 忽略：下一次启动会重新覆盖 */
    }
  }
  clearInstanceRecord(root);
}

// ── 跨检出实例注册表（`pnpm dev:status` / `pnpm dev:clean` 的读数来源）────────
//
// 会话锚点落在**各自检出**的 `run/` 下，它只回答「**本检出**上一位编排器还在不在」。
// 多分支并行开发时，「branch5 的 next 占着 5 GB 挂了一夜」这种现场单份检出看不见 ——
// 要发现它必须先知道**别的检出**在哪、跑着谁。所以每条会话在写锚点时镜像进一处
// **跨检出共享**的目录（`<app-data>/dev-instances/instance-<hash>.json`，可用
// `COMFY_DEV_REGISTRY_DIR` 覆盖），记录里带 `root` 与 `child_pids` 并随心跳刷新
// `updated_at`：记录带分支路径 + 动手前复核命令行归属 ⇒ 跨分支不误杀。
//
// 落盘失败一律静默（观测面不是启动的前提），与会话锚点同档。

/** 注册表目录的环境变量覆盖键（测试与高级用户可把观测面指到别处）。 */
export const REGISTRY_DIR_ENV = "COMFY_DEV_REGISTRY_DIR";
/** 跨检出自动清理的宽限：心跳过期只说明「可能死了」，要**跨检动手**得再保守一档
 *  （机器休眠 / 卡顿恢复时心跳会整段陈旧，而编排器其实还活着）。 */
export const ORPHAN_GRACE_MS = HEARTBEAT_STALE_MS * 10;

/** 一条实例记录（`instance-<hash>.json`）。
 * @typedef {object} InstanceRecord
 * @property {string} root 检出根（绝对路径）
 * @property {number|null} app_port 本次使用的端口
 * @property {number} launcher_pid 编排器 PID
 * @property {number[]} child_pids 它拉起的子进程
 * @property {string} mode 启动模式：web / tauri / prebuilt
 * @property {string} started_at ISO 时间戳
 * @property {number} updated_at 心跳毫秒时间戳
 * @property {string|null} branch 启动时的分支名
 * @property {string|null} commit 启动时的 HEAD
 */

/** @param {string} root @returns {string} 归一化根（小写、正斜杠、无尾斜杠） */
export function normalizeInstanceRoot(root) {
  return root.replaceAll("\\", "/").toLowerCase().replace(/\/+$/, "");
}

/** 注册表目录：显式覆盖 > OS app-data 下的 `dev-instances`。
 *
 *  测试档（vitest 置 `VITEST` / `NODE_ENV=test`）落进 OS 临时目录下的独立子目录，
 *  不碰真实 app-data —— 夹具里的 `writeSession` 会把一堆假检出写进那里。
 * @param {Record<string, string | undefined>} [env] @returns {string} */
export function registryDir(env = process.env) {
  const override = env[REGISTRY_DIR_ENV];
  if (override) {
    return override;
  }
  if (env["VITEST"] === "1" || env["VITEST"] === "true" || env["NODE_ENV"] === "test") {
    return path.join(os.tmpdir(), `comfyapp-dev-instances-test-${process.pid}`);
  }
  return path.join(resolveAppDataDir({ env }), "dev-instances");
}

/** 某检出根的注册表文件路径（文件名按归一化根的哈希，跨分支互不覆盖）。
 * @param {string} root @param {Record<string, string | undefined>} [env] @returns {string} */
export function instanceRecordPath(root, env = process.env) {
  const key = crypto.createHash("sha1").update(normalizeInstanceRoot(root)).digest("hex");
  return path.join(registryDir(env), `instance-${key.slice(0, 16)}.json`);
}

/** 由会话锚点拼出一条注册表记录（纯函数；`head` 缺省时读一次分支 / commit）。
 * @param {string} root @param {LauncherSession} session
 * @param {{ now?: number, head?: { branch: string | null, commit: string | null } }} [options]
 * @returns {InstanceRecord} */
export function buildInstanceRecord(root, session, { now = Date.now(), head } = {}) {
  const gitHead = head ?? readGitHead(root);
  const port = Number(session.app_port);
  return {
    root: path.resolve(root),
    app_port: Number.isInteger(port) && port > 0 ? port : null,
    launcher_pid: Number(session.launcher_pid),
    child_pids: (Array.isArray(session.child_pids) ? session.child_pids : [])
      .map(Number)
      .filter((pid) => Number.isInteger(pid) && pid > 0),
    mode: typeof session.mode === "string" ? session.mode : "",
    started_at:
      typeof session.started_at === "string" ? session.started_at : new Date(now).toISOString(),
    updated_at: now,
    branch: gitHead.branch ?? null,
    commit: gitHead.commit ?? null,
  };
}

/** 镜像一条实例记录（原子写；失败静默 —— 观测面不阻断启动）。
 * @param {string} root @param {LauncherSession} session
 * @param {{ env?: Record<string, string | undefined>, now?: number }} [options]
 * @returns {string | null} */
export function mirrorInstanceRecord(root, session, { env = process.env, now = Date.now() } = {}) {
  const file = instanceRecordPath(root, env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeJson(file, buildInstanceRecord(root, session, { now }));
    return file;
  } catch {
    return null;
  }
}

/** 只刷新注册表心跳（记录不存在时不凭空造 —— 那是没启动过的东西）。
 * @param {string} root @param {{ env?: Record<string, string | undefined>, now?: number }} [options]
 * @returns {boolean} */
export function touchInstanceRecord(root, { env = process.env, now = Date.now() } = {}) {
  const file = instanceRecordPath(root, env);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (typeof parsed !== "object" || parsed === null) {
      return false;
    }
    /** @type {Record<string, unknown>} */
    const record = parsed;
    writeJson(file, { ...record, updated_at: now });
    return true;
  } catch {
    return false;
  }
}

/** 删掉某检出的注册表记录。
 * @param {string} root @param {{ env?: Record<string, string | undefined> }} [options] */
export function clearInstanceRecord(root, { env = process.env } = {}) {
  try {
    fs.rmSync(instanceRecordPath(root, env), { force: true });
  } catch {
    /* 删不掉不影响任何判定：下一位会覆盖，心跳过期后也会被宽限清掉 */
  }
}

/** 读全部实例记录（目录不存在 = 空表；单份损坏跳过，不带走整份读数）。
 * @param {{ env?: Record<string, string | undefined> }} [options]
 * @returns {Array<{ file: string, record: InstanceRecord }>} */
export function readInstanceRecords({ env = process.env } = {}) {
  const dir = registryDir(env);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  /** @type {Array<{ file: string, record: InstanceRecord }>} */
  const out = [];
  for (const name of names.sort()) {
    if (!/^instance-[0-9a-f]+\.json$/.test(name)) {
      continue;
    }
    const file = path.join(dir, name);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null) {
      continue;
    }
    /** @type {Record<string, unknown>} */
    const row = parsed;
    if (typeof row["root"] !== "string" || !Number.isFinite(Number(row["launcher_pid"]))) {
      continue;
    }
    const port = row["app_port"];
    const children = row["child_pids"];
    out.push({
      file,
      record: {
        root: row["root"],
        app_port: typeof port === "number" ? port : null,
        launcher_pid: Number(row["launcher_pid"]),
        child_pids: Array.isArray(children) ? children.map(Number) : [],
        mode: typeof row["mode"] === "string" ? row["mode"] : "",
        started_at: typeof row["started_at"] === "string" ? row["started_at"] : "",
        updated_at: Number(row["updated_at"] ?? 0),
        branch: typeof row["branch"] === "string" ? row["branch"] : null,
        commit: typeof row["commit"] === "string" ? row["commit"] : null,
      },
    });
  }
  return out;
}

/** 上一位编排器是不是还活着（心跳新鲜 **且** PID 在）。
 * @param {InstanceRecord} record
 * @param {{ now?: number, ttlMs?: number, isAlive?: (pid: number) => boolean }} [options]
 * @returns {boolean} */
export function isRecordOwnerAlive(
  record,
  { now = Date.now(), ttlMs = HEARTBEAT_STALE_MS, isAlive = isPidAlive } = {},
) {
  if (now - record.updated_at > ttlMs) {
    return false;
  }
  return isAlive(record.launcher_pid);
}

/** 这条记录还算不算「真孤儿」（跨检出清理的唯一判据）。
 *
 *  两条任一成立即可：编排器 PID 已经不在（心跳新鲜也没用，它已经死了），
 *  或心跳陈旧超过宽限（`ORPHAN_GRACE_MS`，比本检出的 30s 阈值松一档 —— 跨检动手
 *  要容忍机器休眠 / 卡顿时的心跳空窗）。
 * @param {InstanceRecord} record
 * @param {{ now?: number, graceMs?: number, isAlive?: (pid: number) => boolean }} [options]
 * @returns {boolean} */
export function isOrphanRecord(
  record,
  { now = Date.now(), graceMs = ORPHAN_GRACE_MS, isAlive = isPidAlive } = {},
) {
  if (!isAlive(record.launcher_pid)) {
    return true;
  }
  return now - record.updated_at > graceMs;
}

/**
 * **孤儿清理计划**（纯判定；`pnpm dev:clean` 与编排器启动自清共用这一份）。
 *
 * 心跳还新鲜的活会话默认不碰（停在别人正在用的实例上 = 打断编译）；未登记的手工实例
 * 没有心跳可判，要 `all` / `root` 显式点名才纳入（「显式动作不许推断」）。
 *
 * @param {Array<{ root: string, registered: boolean, ownerAlive: boolean,
 *                 heartbeatAgeMs: number | null, pids: number[] }>} instances
 * @param {{ root?: string, all?: boolean, graceMs?: number }} [options]
 * 每条 target 带 `live`：true = 本来是活会话 / 显式点名才纳入（调用方据此区分「收孤儿」与
 * 「用户点名收活会话」）。
 * @returns {{ targets: Array<{ root: string, reason: string, pids: number[], live: boolean }>,
 *             skipped: Array<{ root: string, reason: string }> }}
 */
export function planOrphanTargets(
  instances,
  { root, all = false, graceMs = ORPHAN_GRACE_MS } = {},
) {
  const only = root ? normalizeInstanceRoot(root) : null;
  /** @type {Array<{ root: string, reason: string, pids: number[], live: boolean }>} */
  const targets = [];
  /** @type {Array<{ root: string, reason: string }>} */
  const skipped = [];
  for (const instance of instances) {
    if (only !== null && normalizeInstanceRoot(instance.root) !== only) {
      skipped.push({ root: instance.root, reason: "不在本次 --root 范围内" });
      continue;
    }
    if (instance.pids.length === 0) {
      skipped.push({ root: instance.root, reason: "没有命令行落在该检出内的进程" });
      continue;
    }
    if (!instance.registered) {
      if (all || only !== null) {
        targets.push({
          root: instance.root,
          reason: "未登记实例（手工启动），由 --all / --root 显式点名",
          pids: instance.pids,
          live: true,
        });
      } else {
        skipped.push({
          root: instance.root,
          reason: "未登记（手工启动，没有心跳可判）—— 要收它请显式 --root 或 --all",
        });
      }
      continue;
    }
    const staleBeat = instance.heartbeatAgeMs === null || instance.heartbeatAgeMs > graceMs;
    if (!instance.ownerAlive || staleBeat) {
      targets.push({
        root: instance.root,
        reason: instance.ownerAlive
          ? `心跳陈旧超过宽限（${Math.round(graceMs / 1000)}s，判为孤儿）`
          : "编排器 PID 已不在（孤儿）",
        pids: instance.pids,
        live: false,
      });
      continue;
    }
    if (all) {
      targets.push({
        root: instance.root,
        reason: "活会话，由 --all 显式点名",
        pids: instance.pids,
        live: true,
      });
    } else {
      skipped.push({ root: instance.root, reason: "活会话（心跳新鲜 · 编排器还在）" });
    }
  }
  return { targets, skipped };
}
