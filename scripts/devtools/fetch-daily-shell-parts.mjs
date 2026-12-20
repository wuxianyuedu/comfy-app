import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";

/**
 * tasklist 子进程结果里本脚本用得到的形状（比 SpawnSyncReturns 宽松，便于测试注入）。
 *
 * @typedef {{status: number | null, stdout?: string | Buffer | null}} TasklistSpawnResult
 */

export const SHORTCUT_NAME = "Comfy APP.lnk";

/**
 * 用户级令牌文件候选路径（按优先级）。用于双击/无参运行时的持久化鉴权配置（相关记录）。
 *
 * @param {Record<string, string | undefined>} env
 * @param {NodeJS.Platform} [platform]
 * @returns {string[]}
 */
export function tokenConfigPaths(env = process.env, platform = process.platform) {
  /* homedir 先从传入的 env 里取（`HOME` / `USERPROFILE`）：候选路径是「用户级」的，
   * 而 `os.homedir()` 读的是进程启动时的真实用户，注入 env 做验证时会指错人。 */
  const home = (env.HOME ?? env.USERPROFILE ?? "").trim() || os.homedir();
  /** @type {string[]} */
  const paths = [];
  if (platform === "win32") {
    const appData = (env.APPDATA ?? "").trim();
    if (appData) {
      paths.push(path.join(appData, "comfy-app", "cnb-release-token"));
    }
    paths.push(path.join(home, "AppData", "Roaming", "comfy-app", "cnb-release-token"));
  }
  // 通用位置（跨平台兜底，Windows 上也可用）
  paths.push(path.join(home, ".config", "comfy-app", "cnb-release-token"));
  paths.push(path.join(home, ".comfy-app", "cnb-release-token"));
  // 去重并保序
  return [...new Set(paths.map((p) => path.normalize(p)))];
}

/**
 * @param {string[]} paths
 * @param {{readFileSync?: (path: string, encoding: BufferEncoding) => string | Buffer}} [io]
 */
export function readTokenFromConfigFiles(paths, io = {}) {
  const readFileSync = io.readFileSync ?? fs.readFileSync;
  for (const file of paths) {
    try {
      const raw = readFileSync(file, "utf8");
      // 仅取首个非空行，避免误读多行文件里的注释/噪声
      const token =
        String(raw)
          .replace(/^\uFEFF/u, "")
          .split(/\r?\n/u)
          .map((l) => l.trim())
          .find((l) => l.length > 0) ?? "";
      if (token) {
        return { token, from: path.normalize(file) };
      }
    } catch {
      // 文件不存在或不可读：继续尝试下一候选
    }
  }
  return { token: "", from: "" };
}

/**
 * @param {Record<string, string | undefined>} env
 * @param {string} explicit
 * @param {{platform?: NodeJS.Platform, configPaths?: string[], readFileSync?: (path: string, encoding: BufferEncoding) => string | Buffer}} [opts]
 */
export function resolveToken(env, explicit, opts = {}) {
  const direct = explicit.trim();
  if (direct) {
    return { token: direct, from: "--token" };
  }
  for (const key of ["CNB_RELEASE_TOKEN", "CNB_TOKEN", "CNB_ISSUE_TOKEN"]) {
    const value = (env[key] ?? "").trim();
    if (value) {
      return { token: value, from: key };
    }
  }
  const paths = opts.configPaths ?? tokenConfigPaths(env, opts.platform ?? process.platform);
  return readTokenFromConfigFiles(paths, { readFileSync: opts.readFileSync });
}

/**
 * 是能按字段取值的普通对象（type predicate，避开 JSON.parse 的 any 断言；
 * 与 `ci-ga-desktop-relay.mjs` 的同名判据同形 —— 本脚本是 node 直跑的独立件，
 * 不 import `src/lib/is-record`）。
 *
 * @param {unknown} v 任意值
 * @returns {v is Record<string, unknown>} true ⇒ 可按键取值
 */
export function isPlainObject(v) {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * 把构建信息的 `built_at`（回传侧 `new Date().toISOString()` 的 ISO UTC 文本）
 * 换算成本地时间展示，并保留 UTC 原值供对账。此前原样打印 ISO 串——中国用户在
 * CNB Release 页看到的是北京时间（如 19:50），脚本输出却是 `…T11:50…Z`，会被
 * 误读成上午构建的（相关记录）。解析不了（非 ISO 文本）就原样给出，不抛错。
 *
 * @param {string} raw 附件里的 built_at 原文
 * @returns {string} 可直接拼进「构建时间」一行的文本
 */
export function describeBuiltAt(raw) {
  const ms = Date.parse(raw);
  if (!Number.isFinite(ms)) {
    return raw;
  }
  const d = new Date(ms);
  const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
  const local =
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  return `${local}（本地；UTC 原值 ${raw}）`;
}

/**
 * 把构建信息附件整理成给人看的两段话（相关记录）：`info` 进 stdout（构建时间 /
 * commit / run + 对账结果），校验不一致的 `warn` 进 stderr。字段缺席就少念；
 * sha256 / 大小与到手字节对不上要明说（nightly 滚动覆盖时「exe 与清单不同批」
 * 是最常见的来源），但不下架已到手的壳 —— 壳本身能用，要紧的是让人知道拿到的
 * 不是清单里那一份。附件不是合法 JSON 同样降级，不抛。
 *
 * @param {Buffer} infoBytes 构建信息附件的原始字节
 * @param {{exeBytes: number, exeSha256: string}} actual 到手 exe 的实测值
 * @returns {{info: string, warn: string}}
 */
export function describeBuildInfo(infoBytes, actual) {
  let parsed;
  try {
    parsed = JSON.parse(infoBytes.toString("utf8"));
  } catch {
    return {
      info: "[fetch-daily-shell] 构建信息附件不是合法 JSON —— 构建时间与来源以 Release 页为准。\n",
      warn: "",
    };
  }
  const rec = isPlainObject(parsed) ? parsed : {};
  /**
   * 取字符串字段并去首尾空白；缺席 / 非字符串一律空串（不抛、不断言）。
   *
   * @param {Record<string, unknown>} source
   * @param {string} key
   * @returns {string}
   */
  const text = (source, key) => {
    const value = source[key];
    return typeof value === "string" ? value.trim() : "";
  };
  const parts = [];
  const builtAt = text(rec, "built_at");
  if (builtAt) {
    parts.push(`构建时间 ${describeBuiltAt(builtAt)}`);
  }
  const commit = text(rec, "commit");
  if (commit) {
    parts.push(`commit ${commit.slice(0, 12)}`);
  }
  const runId = text(rec, "run_id");
  if (runId) {
    parts.push(`run ${runId}`);
  }
  const head =
    parts.length > 0
      ? `[fetch-daily-shell] 构建信息：${parts.join(" · ")}\n`
      : "[fetch-daily-shell] 构建信息附件在场但没有可读字段 —— 构建时间与来源以 Release 页为准。\n";
  /** @type {string[]} */
  const checks = [];
  /** @type {string[]} */
  const mismatches = [];
  const manifestSha = text(rec, "sha256");
  if (manifestSha) {
    if (manifestSha.toLowerCase() === actual.exeSha256.toLowerCase()) {
      checks.push("sha256 一致");
    } else {
      mismatches.push(
        `sha256 与构建信息不一致（清单 ${manifestSha.slice(0, 12)}… / 实测 ${actual.exeSha256.slice(0, 12)}…）` +
          "—— 多半是 nightly 滚动覆盖时 exe 与清单不同批",
      );
    }
  }
  const manifestSize = typeof rec.size === "number" ? rec.size : -1;
  if (manifestSize >= 0) {
    if (manifestSize === actual.exeBytes) {
      checks.push(`大小一致（${String(manifestSize)} 字节）`);
    } else {
      mismatches.push(
        `大小与构建信息不一致（清单 ${String(manifestSize)} / 实测 ${String(actual.exeBytes)}）`,
      );
    }
  }
  const info =
    checks.length > 0 ? `${head}[fetch-daily-shell] 校验：${checks.join(" · ")}\n` : head;
  const warn =
    mismatches.length > 0
      ? `[fetch-daily-shell] ⚠ ${mismatches.join("；")} —— 壳本体已到手，但与清单对不上，别拿它当清单里那一份排查问题。\n`
      : "";
  return { info, warn };
}

/**
 * @param {string} url
 * @param {{token: string, fetchImpl?: typeof fetch}} io
 */
export async function downloadToBuffer(url, io) {
  const fetchImpl = io.fetchImpl ?? fetch;
  /** @type {RequestInit} */
  const init = {
    headers: {},
    redirect: "follow",
  };
  const attempts = io.token
    ? [
        { auth: false, label: "anonymous" },
        { auth: true, label: "authenticated" },
      ]
    : [{ auth: false, label: "anonymous" }];

  /** @type {Response | null} */
  let last = null;
  /* oxlint-disable no-await-in-loop -- 顺序尝试匿名/鉴权下载与回退读取响应体，不能并行 */
  for (const attempt of attempts) {
    /** @type {Record<string, string>} */
    const headers = {};
    if (attempt.auth && io.token) {
      headers.Authorization = `Bearer ${io.token}`;
    }
    const res = await fetchImpl(url, { ...init, headers });
    last = res;
    if (res.ok) {
      const ab = await res.arrayBuffer();
      return {
        ok: true,
        status: res.status,
        bytes: Buffer.from(ab),
        auth: attempt.auth,
      };
    }
    // 401/403 且还有带 token 的尝试机会时重试一次
    if ((res.status === 401 || res.status === 403) && !attempt.auth && io.token) {
      continue;
    }
    // 其他失败直接返回
    const text = await safeReadText(res);
    return {
      ok: false,
      status: res.status,
      detail: text,
      auth: attempt.auth,
    };
  }
  /* oxlint-enable no-await-in-loop */

  if (last) {
    const detail = await safeReadText(last);
    return {
      ok: false,
      status: last.status,
      detail,
      auth: false,
    };
  }
  return { ok: false, status: 0, detail: "no response", auth: false };
}

/**
 * @param {Response} res
 */
export async function safeReadText(res) {
  try {
    const text = await res.text();
    return text.slice(0, 500);
  } catch {
    return "";
  }
}

/**
 * @param {{root: string, exeAbs: string, force: boolean, dryRun: boolean, platform?: NodeJS.Platform, spawn?: typeof spawnSync, exists?: typeof fs.existsSync, log?: (s:string)=>void}} opts
 */
export function ensureRootShortcut(opts) {
  const platform = opts.platform ?? process.platform;
  const spawn = opts.spawn ?? spawnSync;
  const exists = opts.exists ?? fs.existsSync;
  const log = opts.log ?? ((s) => process.stdout.write(`${s}\n`));
  const shortcut = path.join(opts.root, SHORTCUT_NAME);

  if (platform !== "win32") {
    log(`[fetch-daily-shell] 非 Windows 平台，跳过快捷方式（${SHORTCUT_NAME} 为 .lnk）。`);
    return { ok: true, skipped: true, reason: "non-windows" };
  }
  if (exists(shortcut) && !opts.force) {
    log(`[fetch-daily-shell] 快捷方式已存在，跳过：${shortcut}`);
    return { ok: true, skipped: true, reason: "exists" };
  }
  if (opts.dryRun) {
    log(`[fetch-daily-shell] dry-run：将生成快捷方式 ${shortcut} -> ${opts.exeAbs}`);
    return { ok: true, skipped: true, reason: "dry-run" };
  }

  const script = path.join(opts.root, "tools", "start", "Create-AppShortcut.ps1");
  if (!exists(script)) {
    return { ok: false, skipped: false, reason: `未找到快捷方式脚本：${script}` };
  }

  const res = spawn(
    "powershell.exe",
    [
      "-NoProfile",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-ExePath",
      opts.exeAbs,
      "-ProjectRoot",
      opts.root,
    ],
    { cwd: opts.root, encoding: "utf8", stdio: "pipe" },
  );
  if (res.status !== 0) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const stderr = String(res.stderr ?? "").trim();
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    const stdout = String(res.stdout ?? "").trim();
    const err = stderr === "" ? stdout : stderr;
    return {
      ok: false,
      skipped: false,
      reason: err === "" ? `exit ${String(res.status)}` : err,
    };
  }
  log(`[fetch-daily-shell] 已确保快捷方式：${shortcut}`);
  return { ok: true, skipped: false, reason: "created" };
}
