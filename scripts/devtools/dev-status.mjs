#!/usr/bin/env node
/* sequential-await: 多检出实例逐个探活（先读进程表 / 端口表，再逐检试点探），顺序才是读数语义 */
/**
 * dev-status.mjs —— **这台机器上各检出的开发实例总览**（`pnpm dev:status`）。
 *
 * ## 它回答的那一问
 *
 * 「现在都跑着哪些检出的 dev 实例、在哪个端口、吃多少内存、还有没有连接、谁是挂了一夜
 * 的孤儿。」此前只能各看一块：`status:checkout` 只报本检出、`inspect:runtime` 只探本检出
 * 解析出来的端口族、`ship --status` 只管那一次 ship —— 跨分支的孤儿（next 占着 5 GB
 * 挂一夜）谁都看不见。
 *
 * ## 它是读数，不是判据
 *
 * 归属与进程表全部转调 `launcher-core/**` 的既有判据（`processTable` / `listeningPortMap`
 * / `establishedConnectionsOnPort` / `cmdlineBelongsToRoot`），本入口只归并并打印。
 * **只读**：一个进程都不碰（要清孤儿请 `pnpm dev:clean`）。
 *
 * 用法：
 *   pnpm dev:status            人读的一屏
 *   pnpm --silent dev:status --json   机器读（stdout 只有 JSON）
 * 退出码：0 = 量到了（无论有没有实例）；2 = 探测没跑起来（没量到）/ 用法错。
 */
import process from "node:process";
import { pathToFileURL } from "node:url";

import { resolveRepoRoot } from "../app-port.mjs";
import { inspectInstances } from "../launcher-core/dev-instances.mjs";
import { ProbeUnavailableError } from "../launcher-core/procs.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const TAG = "[dev:status]";

/**
 * 把字节折成人读（1.2 GB / 512 MB / 3 KB）。
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[index] ?? ""}`.trim();
}

/**
 * 心跳年龄的人读（「刚刚」/「12 分钟」/「3 小时」）。
 * @param {number | null} ageMs
 * @returns {string}
 */
export function formatAge(ageMs) {
  if (ageMs === null || !Number.isFinite(ageMs)) {
    return "（无心跳）";
  }
  if (ageMs < 15_000) {
    return "刚刚";
  }
  if (ageMs < 3_600_000) {
    return `${Math.round(ageMs / 60_000)} 分钟`;
  }
  if (ageMs < 86_400_000) {
    return `${(ageMs / 3_600_000).toFixed(1)} 小时`;
  }
  return `${(ageMs / 86_400_000).toFixed(1)} 天`;
}

/**
 * 一个实例的一行读数（纯函数，便于用例喂形状）。
 * @param {import("../launcher-core/dev-instances.mjs").InstanceReading} instance
 * @returns {string}
 */
export function describeInstance(instance) {
  if (instance.pids.length === 0) {
    const branch = instance.branch ?? "(游离/未知分支)";
    return `${instance.root} · ${branch} · 未在跑（端口 ${instance.appPort ?? "?"} 上无本检出进程）`;
  }
  let state = "残留（编排器已不在）";
  if (!instance.registered) {
    state = "未登记（手工启动）";
  } else if (instance.orphan) {
    state = "孤儿（编排器已不在 / 心跳陈旧）";
  } else if (instance.ownerAlive) {
    state = "在跑（编排器在）";
  }
  const port = typeof instance.appPort === "number" ? String(instance.appPort) : "?";
  const conn =
    instance.connections === null ? "连接数没量到" : `${instance.connections} 条已建立连接`;
  const branch = instance.branch ?? "(游离/未知分支)";
  return (
    `${instance.root} · ${branch} · 端口 ${port} · ${formatBytes(instance.rssBytes)} · ${conn}` +
    ` · ${state} · 已运行 ${formatAge(instance.heartbeatAgeMs)} · PID ${instance.pids.join(", ") || "(无)"}`
  );
}

/**
 * 跑一次总览并打印。
 * @param {{ json?: boolean, log?: (s: string) => void, root?: string }} [options]
 * @returns {Promise<number>}
 */
export async function devStatus({
  json = false,
  log = (s) => writeStdout(`${s}\n`),
  root = resolveRepoRoot(),
} = {}) {
  /** @type {import("../launcher-core/dev-instances.mjs").InstancesReading} */
  let reading;
  try {
    reading = await inspectInstances({ root });
  } catch (error) {
    const reason =
      error instanceof ProbeUnavailableError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    log(`${TAG} 探测没跑起来（${reason}）⇒ 没量到，不落「没有实例」。`);
    return 2;
  }
  if (json) {
    log(
      JSON.stringify(
        { root, generatedAt: reading.generatedAt, instances: reading.instances },
        null,
        2,
      ),
    );
    return 0;
  }
  if (reading.instances.length === 0) {
    log(`${TAG} 没有发现任何检出的开发实例。`);
    return 0;
  }
  const totalRss = reading.instances.reduce((sum, item) => sum + item.rssBytes, 0);
  log(
    `${TAG} 本机检出 ${reading.instances.length} 个 · 合计常驻内存 ${formatBytes(totalRss)}` +
      `（只读；清孤儿用 pnpm dev:clean）`,
  );
  for (const instance of reading.instances) {
    log(`  ${describeInstance(instance)}`);
    for (const proc of instance.processes) {
      const portPart = proc.port === null ? "" : ` · 端口 ${proc.port}`;
      log(
        `    PID ${proc.pid} · ${formatBytes(proc.rssBytes)}${portPart} · ${proc.cmdline.slice(0, 120)}`,
      );
    }
    for (const note of instance.notes) {
      log(`    注：${note}`);
    }
  }
  return 0;
}

/** @param {string[]} argv */
export async function main(argv) {
  const bad = argv.filter((a) => a !== "--json");
  if (bad.length > 0) {
    process.stderr.write(`用法：pnpm dev:status [--json]\n  只读，不回收任何进程。\n`);
    return 2;
  }
  if (argv.includes("--json")) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }
  return devStatus({ json: argv.includes("--json") });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(scriptArgs());
}
