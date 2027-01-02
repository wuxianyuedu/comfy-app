/* sequential-await: 顺序尝试匿名/鉴权下载与回退读取响应体，不能并行 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { writeStdout } from "../lib/gate.mjs";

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
  const home = (env["HOME"] ?? env["USERPROFILE"] ?? "").trim() || os.homedir();
  /** @type {string[]} */
  const paths = [];
  if (platform === "win32") {
    const appData = (env["APPDATA"] ?? "").trim();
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
 * @param {{readFileSync?: ((path: string, encoding: BufferEncoding) => string | Buffer) | undefined}} [io]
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
 * @returns {{info: string, warn: string, inputsHash: string}}
 */
export function describeBuildInfo(infoBytes, actual) {
  let parsed;
  try {
    parsed = JSON.parse(infoBytes.toString("utf8"));
  } catch {
    return {
      info: "[fetch-daily-shell] 构建信息附件不是合法 JSON —— 构建时间与来源以 Release 页为准。\n",
      warn: "",
      inputsHash: "",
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
  const inputsHash = text(rec, "inputs_hash");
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
  const manifestSize = typeof rec["size"] === "number" ? rec["size"] : -1;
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
  return { info, warn, inputsHash };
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
  for (const attempt of attempts) {
    /** @type {Record<string, string>} */
    const headers = {};
    if (attempt.auth && io.token) {
      headers["Authorization"] = `Bearer ${io.token}`;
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
  const log = opts.log ?? ((s) => writeStdout(`${s}\n`));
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
    const stderr = String(res.stderr).trim();
    const stdout = String(res.stdout).trim();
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

/**
 * rename 落位时值得重试的错误码：Windows 上目标文件被其它句柄短暂占用时，
 * `MoveFileEx(REPLACE_EXISTING)` 会以 EPERM / EACCES / EBUSY 失败，而占用方
 * （杀软扫描、索引器、备份工具）往往几秒内就放手 —— 退避重试比直接失败更有用。
 */
const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

/** 重试间隔（毫秒），总预算约 3 秒：足以跨过一次杀软扫描，又不至于让双击入口久等。 */
export const RENAME_RETRY_DELAYS_MS = [100, 200, 400, 800, 1600];

/**
 * 按映像名列举正在运行的进程（只读查询，不杀进程）。用于落位失败时回答
 * 「是不是应用还开着」—— Windows 上运行中的 exe 会被系统锁住，rename 覆盖必失败。
 *
 * @param {string} imageName 目标文件名（如 app.exe）
 * @param {{platform?: NodeJS.Platform, spawnImpl?: (command: string, args: string[], options?: {encoding: "utf8", windowsHide: boolean, stdio: "pipe"}) => TasklistSpawnResult}} [io]
 * @returns {Array<{name: string, pid: number}>}
 */
export function findRunningProcessesByImage(imageName, io = {}) {
  const platform = io.platform ?? process.platform;
  const spawnImpl = io.spawnImpl ?? spawnSync;
  if (platform !== "win32" || !imageName) {
    return [];
  }
  let res;
  try {
    res = spawnImpl("tasklist", ["/FI", `IMAGENAME eq ${imageName}`, "/FO", "CSV", "/NH"], {
      encoding: "utf8",
      windowsHide: true,
      stdio: "pipe",
    });
  } catch {
    return [];
  }
  if (res.status !== 0 || !res.stdout) {
    return [];
  }
  /** @type {Array<{name: string, pid: number}>} */
  const found = [];
  const lower = imageName.toLowerCase();
  for (const row of String(res.stdout).split(/\r?\n/u)) {
    /* CSV 行形如 `"app.exe","1234","Console","1","…"`；首列映像名、次列 PID。 */
    const m = row.match(/^"(?<name>[^"]+)"\s*,\s*"(?<pid>\d+)"/u);
    const name = m?.groups?.["name"];
    const pid = m?.groups?.["pid"];
    if (name !== undefined && pid !== undefined && name.trim().toLowerCase() === lower) {
      found.push({ name: name.trim(), pid: Number(pid) });
    }
  }
  return found;
}

/**
 * 把 rename 失败翻译成「下一步做什么」。目标被锁在 Windows 上最常见的原因是
 * 旧壳还在运行（或杀软正在扫描）；按能不能查到同名进程分别给提示。
 *
 * @param {NodeJS.ErrnoException} err rename 抛出的原始错误
 * @param {string} outAbs 目标落点绝对路径
 * @param {{platform?: NodeJS.Platform, spawnImpl?: (command: string, args: string[], options?: {encoding: "utf8", windowsHide: boolean, stdio: "pipe"}) => TasklistSpawnResult}} [io]
 * @returns {string}
 */
export function describeRenameFailure(err, outAbs, io = {}) {
  const tag = err.code ? `（${err.code}）` : "";
  const lines = [`无法把下载的壳落位到 ${outAbs}${tag}：${err.message}。`];
  const running = findRunningProcessesByImage(path.basename(outAbs), io);
  if (running.length > 0) {
    const pids = running.map((p) => `${p.name}(PID ${p.pid})`).join("、");
    lines.push(
      `检测到同名进程正在运行：${pids} —— 它锁住了目标文件。请先退出 Comfy APP（注意托盘/后台实例），再重新获取。`,
    );
  } else {
    lines.push(
      "目标文件被占用：多半是应用仍在运行、或杀毒软件正在扫描新文件。请先关闭应用，稍等几秒后重试；若反复出现，把杀软的该目录扫描加入白名单。",
    );
  }
  return lines.join("\n");
}

/**
 * 原子落盘：先写同目录临时文件，再 rename 到目标。rename 遇到可重试的占用错误时
 * 按退避间隔重试；耗尽后清掉临时文件，并抛出带「下一步」提示的错误（保留原错误为 cause）。
 *
 * @param {string} outAbs
 * @param {Buffer} bytes
 * @param {{delays?: number[], sleep?: (ms: number) => Promise<void>, platform?: NodeJS.Platform, spawnImpl?: (command: string, args: string[], options?: {encoding: "utf8", windowsHide: boolean, stdio: "pipe"}) => TasklistSpawnResult}} [opts]
 */
export async function writeFileAtomic(outAbs, bytes, opts = {}) {
  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const tmp = `${outAbs}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, bytes);
  const delays = opts.delays ?? RENAME_RETRY_DELAYS_MS;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, outAbs);
      return;
    } catch (error) {
      if (!isRetryableRenameError(error)) {
        /* 非占用类错误不是重试能解决的：清掉临时文件后原样抛出，不包装占用提示。 */
        removeTempQuietly(tmp);
        throw error;
      }
      if (attempt >= delays.length) {
        removeTempQuietly(tmp);
        const wrapped = new Error(describeRenameFailure(error, outAbs, opts));
        wrapped.cause = error;
        throw wrapped;
      }
      await sleep(delays[attempt] ?? 0);
    }
  }
}

/**
 * 判断抛出的值是不是「目标被占用」一族的 rename 错误（EPERM / EACCES / EBUSY）。
 * 用类型守卫收窄 unknown，避免对 unknown 做不安全断言。
 *
 * @param {unknown} v
 * @returns {v is NodeJS.ErrnoException}
 */
function isRetryableRenameError(v) {
  if (!(v instanceof Error) || !("code" in v)) {
    return false;
  }
  return RETRYABLE_RENAME_CODES.has(typeof v.code === "string" ? v.code : "");
}

/**
 * 清掉半途残留的临时文件；清不掉就留着，别为清理再抛一个错盖住真因。
 *
 * @param {string} tmp
 */
function removeTempQuietly(tmp) {
  try {
    fs.unlinkSync(tmp);
  } catch {
    /* 残留不影响结论；真因在原错误里 */
  }
}
