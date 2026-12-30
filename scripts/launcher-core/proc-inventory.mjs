/**
 * 监听端口表与「还有没有连接」的**批量读数**（跨检出开发实例总览的取数层）。
 *
 * 为什么不并进 `procs.mjs`：那份已 360 行，再塞两个批量读数会顶到 `max-lines` 的行数
 * 红线（`scripts/lib/oxlint-full-ruleset-stock.mjs` 的硬口径）。职责切分本就这样：
 * `procs.mjs` 答「某个 PID / 某个端口」，本模块答「整张表」；平台机制同族
 * （POSIX `/proc`，Windows `netstat`），不引 lsof / ss。
 *
 * 三态口径与 `procs.mjs` 同一条：**探测起不来就抛 `ProbeUnavailableError`**，
 * 不返回空表 —— 「没量到」与「量到空」必须是两种读数。
 */
import fs from "node:fs";
import path from "node:path";

import { ProbeUnavailableError, isWindows, netstatTcpSnapshot } from "./procs.mjs";

/** 监听 PID → 监听端口（升序去重）的反向表。
 *
 *  `listeningPidsOnPort` 答的是「这个端口上有谁」；多检出总览要的是**反方向**
 *  「这个进程在哪个端口上」—— 未登记的手工 `pnpm dev` 没有会话锚点，端口只能从
 *  监听表反查。
 *  @returns {Promise<Map<number, number[]>>} */
export async function listeningPortMap() {
  /** @type {Map<number, Set<number>>} */
  const out = new Map();
  /** @param {number} pid @param {number} port */
  const add = (pid, port) => {
    const set = out.get(pid);
    if (set) {
      set.add(port);
    } else {
      out.set(pid, new Set([port]));
    }
  };
  if (isWindows()) {
    const text = await netstatTcpSnapshot();
    for (const line of text.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[0] !== "TCP" || cols[3] !== "LISTENING") {
        continue;
      }
      const port = Number.parseInt((cols[1] ?? "").split(":").pop() ?? "", 10);
      const pid = Number.parseInt(cols[4] ?? "", 10);
      if (Number.isInteger(port) && Number.isInteger(pid) && pid > 0) {
        add(pid, port);
      }
    }
    return finalizePortMap(out);
  }
  /** @type {Map<string, number>} inode → 端口 */
  const inodePort = new Map();
  let readable = false;
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
      readable = true;
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10 || cols[3] !== "0A") {
        continue;
      }
      const port = Number.parseInt((cols[1] ?? "").split(":")[1] ?? "", 16);
      const inode = cols[9] ?? "";
      if (inode) {
        inodePort.set(inode, port);
      }
    }
  }
  if (!readable) {
    throw new ProbeUnavailableError("/proc/net/tcp", [], "两份 tcp 表都读不到");
  }
  if (inodePort.size === 0) {
    return finalizePortMap(out);
  }
  let entries;
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    throw new ProbeUnavailableError("/proc", [], "进程表读不到");
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) {
      continue;
    }
    let fds;
    try {
      fds = fs.readdirSync(path.join("/proc", entry, "fd"));
    } catch {
      continue;
    }
    for (const fd of fds) {
      let link;
      try {
        link = fs.readlinkSync(path.join("/proc", entry, "fd", fd));
      } catch {
        continue;
      }
      const inode = /^socket:\[(?<inode>\d+)\]$/.exec(link)?.groups?.["inode"];
      const port = inode ? inodePort.get(inode) : undefined;
      if (port !== undefined) {
        add(Number.parseInt(entry, 10), port);
      }
    }
  }
  return finalizePortMap(out);
}

/** @param {Map<number, Set<number>>} map @returns {Map<number, number[]>} */
function finalizePortMap(map) {
  /** @type {Map<number, number[]>} */
  const out = new Map();
  for (const [pid, ports] of map) {
    out.set(
      pid,
      [...ports].sort((a, b) => a - b),
    );
  }
  return out;
}

/**
 * 某端口上 ESTABLISHED（已建立）连接数。
 *
 * 「还有没有人在用它」的现场读数：孤儿实例占着端口与内存却**已无一条连接**是
 * 回收的第一候选；活会话通常挂着浏览器 / HMR 的几条连接。只数 ESTABLISHED
 * （LISTEN 不算）。探测不到就抛（同族口径）。
 *  @param {number} port @returns {Promise<number>} */
export async function establishedConnectionsOnPort(port) {
  if (isWindows()) {
    const text = await netstatTcpSnapshot();
    let count = 0;
    for (const line of text.split(/\r?\n/)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 5 || cols[0] !== "TCP" || cols[3] !== "ESTABLISHED") {
        continue;
      }
      const local = (cols[1] ?? "").split(":").pop() ?? "";
      const remote = (cols[2] ?? "").split(":").pop() ?? "";
      if (local === String(port) || remote === String(port)) {
        count += 1;
      }
    }
    return count;
  }
  let readable = false;
  let count = 0;
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
      readable = true;
    } catch {
      continue;
    }
    for (const line of text.split("\n").slice(1)) {
      const cols = line.trim().split(/\s+/);
      if (cols.length < 10 || cols[3] !== "01") {
        continue; // 01 = ESTABLISHED
      }
      const localPort = Number.parseInt((cols[1] ?? "").split(":")[1] ?? "", 16);
      const remotePort = Number.parseInt((cols[2] ?? "").split(":")[1] ?? "", 16);
      if (localPort === port || remotePort === port) {
        count += 1;
      }
    }
  }
  if (!readable) {
    throw new ProbeUnavailableError("/proc/net/tcp", [], "两份 tcp 表都读不到");
  }
  return count;
}
