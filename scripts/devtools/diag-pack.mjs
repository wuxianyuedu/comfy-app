#!/usr/bin/env node
/**
 * diag-pack.mjs —— 一键诊断包导出（ISSUE #5410）。
 *
 * 把「用户报障时真正要看的读数」收成一份本地文本包：各日志分区的脱敏尾段、
 * inspect:runtime 的只读快照、版本 / 提交 / 平台信息。只导出、不上传：
 * 上传走现成的 `cnb issues upload-file`，由人显式执行（与截图交付同一条纪律）。
 *
 * 脱敏复用 CI 日志回读那一份实现（`redactSecrets`），路径前缀另做一层替换，
 * 避免把本机用户名与检出绝对路径贴到平台上。
 *
 * 用法：node scripts/devtools/diag-pack.mjs [--since <ISO>] [--tail N] [--out <path>] [--json]
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { latestLog, LOG_ROOT, PARTITIONS, tailLines } from "./logs.mjs";
import { inspectRuntime } from "./inspect-runtime.mjs";
import { redactSecrets } from "../ci/ci-github-verdict-logs.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const DIAG_DIR = path.join(ROOT, "log", "diag");
const DEFAULT_TAIL = 80;
const MAX_BYTES = 512 * 1024;
const KEEP_FILES = 5;

/**
 * 解析参数；未知旗标不当默认值猜，直接报错。
 * @param {ReadonlyArray<string>} argv
 */
export function parseDiagArgs(argv) {
  /** @type {{ since: number | null, tail: number, out: string | null, help: boolean, json: boolean }} */
  const out = { since: null, tail: DEFAULT_TAIL, out: null, help: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (arg === undefined) {
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      out.help = true;
    } else if (arg === "--json") {
      out.json = true;
    } else if (arg === "--since" || arg === "--tail" || arg === "--out") {
      const value = argv[i + 1];
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (value === undefined || value === "") {
        throw new Error(`${arg} 缺少取值`);
      }
      i += 1;
      if (arg === "--since") {
        const ms = Date.parse(value);
        if (Number.isNaN(ms)) {
          throw new Error("--since 需要一个可解析的时刻");
        }
        out.since = ms;
      } else if (arg === "--tail") {
        if (!/^\d+$/.test(value)) {
          throw new Error("--tail 需要一个非负整数");
        }
        out.tail = Number(value);
      } else {
        out.out = value;
      }
    } else {
      throw new Error(`未知旗标：${arg}`);
    }
  }
  return out;
}

/**
 * 文本脱敏：先抹本机路径前缀，再走 CI 日志同款令牌 / 键值形状脱敏。
 * @param {string} text
 * @param {string} root
 * @param {string} home
 */
export function scrubText(text, root, home) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  let out = String(text ?? "");
  if (root !== "") {
    out = out.split(root).join("<root>");
  }
  if (home !== "") {
    out = out.split(home).join("<home>");
  }
  return redactSecrets(out, "");
}

/**
 * 取各分区最近一份日志的脱敏尾段；比 since 更旧的分区直接跳过。
 * @param {{ root?: string, tail?: number, sinceMs?: number | null, now?: number }} options
 */
export async function collectLogTails({
  root = ROOT,
  tail = DEFAULT_TAIL,
  sinceMs = null,
  now = Date.now(),
} = {}) {
  /** @type {Array<{ file: string, partition: string }>} */
  const picked = [];
  for (const partition of PARTITIONS) {
    /* 分区目录可能还没建过（这一运行没写过那一路日志），缺目录按「没量到」跳过。 */
    if (!fs.existsSync(path.join(LOG_ROOT, partition))) {
      continue;
    }
    const file = latestLog(partition, now);
    if (file === null) {
      continue;
    }
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (sinceMs !== null && stat.mtimeMs < sinceMs) {
      continue;
    }
    picked.push({ file, partition });
  }
  const tails = await Promise.all(
    picked.map(async ({ file, partition }) => ({
      name: path.basename(file),
      partition,
      tail: scrubText(await tailLines(file, tail), root, process.env["USERPROFILE"] ?? ""),
    })),
  );
  return tails.filter((row) => row.tail.trim() !== "");
}

/**
 * 拼版本 / 提交 / 平台读数；运行时快照由调用方注入纯字符串，便于用例喂形状。
 * @param {{ runtimeJson?: string, sinceMs?: number | null, platform?: string, node?: string }} input
 */
export function buildManifest({
  runtimeJson = "",
  sinceMs = null,
  platform = process.platform,
  node = process.version,
} = {}) {
  let commit = "没量到";
  let appVersion = "没量到";
  try {
    const res = runCommand("git", ["rev-parse", "--short", "HEAD"], {
      cwd: ROOT,
      encoding: "utf8",
      timeoutMs: 0,
      echo: false,
    });
    if (res.error || res.status !== 0) {
      throw res.error ?? new Error(res.stderr);
    }
    commit = res.stdout.trim();
  } catch {
    /* 不是 git 检出（桌包副本）时如实留「没量到」。 */
  }
  try {
    appVersion = String(
      JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version,
    );
  } catch {
    /* 同上，不猜版本。 */
  }
  /** @type {unknown} */
  let runtime = null;
  if (runtimeJson.trim() !== "") {
    try {
      runtime = JSON.parse(runtimeJson);
    } catch {
      runtime = { note: "运行时快照不是合法 JSON，按原文省略" };
    }
  }
  return {
    appVersion,
    commit,
    node,
    platform,
    runtime,
    since: sinceMs === null ? null : new Date(sinceMs).toISOString(),
  };
}

/**
 * 渲染诊断包正文；超上限时按分区截断并明示截了多少，不把整个 log/ 无脑塞进去。
 * @param {Record<string, unknown>} manifest
 * @param {Array<{ partition: string, name: string, tail: string }>} logs
 */
export function renderBundle(manifest, logs) {
  const head = `# 诊断包\n\n导出的时间、版本与路径均在本机；令牌与本机用户名已抹除。\n\n## 环境\n\n\`\`\`json\n${JSON.stringify(manifest, null, 2)}\n\`\`\`\n`;
  const parts = logs.map(
    (row) => `## 日志 · ${row.partition}（${row.name}）\n\n\`\`\`text\n${row.tail}\n\`\`\``,
  );
  const full = `${head}\n${parts.join("\n\n")}\n`;
  if (Buffer.byteLength(full, "utf8") <= MAX_BYTES) {
    return full;
  }
  let kept = "";
  let omitted = 0;
  for (const part of parts) {
    const next = `${kept}\n\n${part}`;
    if (Buffer.byteLength(`${head}${next}`, "utf8") > MAX_BYTES) {
      omitted += 1;
      continue;
    }
    kept = next;
  }
  return `${head}\n${kept}\n\n> 另有 ${omitted} 个分区因体积上限省略。\n`;
}

/** 按次命名 + 轮转：只保留最近若干份，不写固定名文件。 */
export function nextBundlePath(now = Date.now()) {
  const stamp = new Date(now).toISOString().replaceAll(/[:.]/g, "-");
  return path.join(DIAG_DIR, `diag-pack-${stamp}.md`);
}

/** @param {number} keep */
function rotate(keep) {
  if (!fs.existsSync(DIAG_DIR)) {
    return;
  }
  const files = fs
    .readdirSync(DIAG_DIR)
    .filter((name) => /^diag-pack-.*\.md$/.test(name))
    .sort();
  for (const name of files.slice(0, Math.max(0, files.length - keep))) {
    fs.rmSync(path.join(DIAG_DIR, name), { force: true });
  }
}

async function main() {
  const opts = parseDiagArgs(scriptArgs());
  if (opts.help) {
    writeStdout(
      "用法：pnpm diag:pack [--since <ISO>] [--tail N] [--out <path>] [--json]\n只在本机导出，不上传。\n",
    );
    return;
  }
  /** @type {string} */
  let runtimeJson = "";
  await inspectRuntime({
    json: true,
    log: (text) => {
      runtimeJson = text;
    },
  });
  const logs = await collectLogTails({ tail: opts.tail, sinceMs: opts.since });
  const manifest = buildManifest({ runtimeJson, sinceMs: opts.since });
  const bundle = renderBundle(manifest, logs);
  const out = opts.out === null ? nextBundlePath() : path.resolve(opts.out);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, bundle, "utf8");
  rotate(KEEP_FILES);
  writeStdout(
    `[diag-pack] 已导出 ${out}（${logs.length} 个分区 · ${Buffer.byteLength(bundle, "utf8")} 字节）\n` +
      `  上传（需要你显式执行）：pnpm exec cnb issues upload-file --repo moon-read/comfy-app-t3 --file "${out}" --number <单号>\n`,
  );
  if (opts.json) {
    writeStdout(
      `${JSON.stringify({ logs: logs.map((l) => l.partition), manifest, out }, null, 2)}\n`,
    );
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
