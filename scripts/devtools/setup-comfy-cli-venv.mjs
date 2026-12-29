#!/usr/bin/env node
/**
 * setup-comfy-cli-venv.mjs — 准备 comfy-cli 的 Python 虚拟环境（跨平台唯一实现）。
 *
 * 背景：raw UI-format（liblib 子图）工作流需要交给 comfy-cli 做 UI→API 转换，
 * `src/lib/comfyui/executor-cli.ts` 固定使用 `<项目根>/python-venv/comfy-cli` 下的
 * Python 解释器（读侧按平台认 `Scripts/python.exe` 与 `bin/python`，
 * 见 `src/lib/comfyui/comfy-cli-python.ts`）。该 venv 不存在时 spawn 直接 ENOENT，
 * 用户只看到一串 spawn 报错，无从下手。本脚本把「建 venv → 升 pip → 装 comfy-cli
 * （+ comfy-mcp，工作区 MCP 服务器 `comfy-mcp` 的入口 exe 由它提供，ISSUE #4521）」
 * 固化下来。ISSUE #2197：此前这套逻辑只住在 `setup-comfy-cli-venv.ps1`
 * （Windows 单侧，读侧却早已支持 POSIX 布局）——现在逻辑全部在本文件，
 * `.ps1` 是薄壳入口（定位项目根 → 调用本文件，硬规则 12 的既定形状）。
 *
 * 幂等：venv 已存在且 comfy_cli 可导入时不重装；已就绪的 venv 走「版本检查 →
 * 需要则升级」，默认每 24h 才联网查一次最新版（避免每次启动都打扰 PyPI），
 * `--force` 可跳过节流立即检查。拿不到最新版本信息（离线 / PyPI 不可达）或升级
 * 失败都只记日志并保持已安装版本——venv 仍可用，不阻断启动。
 *
 * PyPI 源（ISSUE #6217）：所有 pip 网络调用带 `-i <镜像>`，取值链
 * `PIP_INDEX_URL`（进程环境变量）> `.env` 同名键 > 仓内默认（清华 TUNA）——
 * 默认进仓让「所有人执行时」直接受益；换源 / 回官方源见 `pipIndexUrl()` 的 JSDoc。
 *
 * POSIX 前置（与 Windows 侧的不对称，#2197 定的口径）：`python3 -m venv` 依赖
 * 系统的 `ensurepip`（Debian/Ubuntu 系要单独的 `python3-venv` 包）。缺件时本脚本
 * **不静默安装**（装系统包要 sudo，不是脚本该做的事），而是打印一条可复制的
 * 安装指引后非零退出 —— Windows 侧的 winget/官网安装同样是人做，两侧对称。
 *
 * 产物：
 *   日志   log/tools/comfy-cli-setup.log
 *   状态   run/comfy-cli-setup.json   （{ phase, message, done, error, updated_at }）
 *   节流   run/comfy-cli-upgrade-check.json （{ last_check_at, installed, latest }）
 *
 * 解释器版本下限**只有一处定义**：`scripts/ci/ci-env-probe.mjs` 的
 * `PYTHON_MIN_VERSION`（环境前提探针与升级指引都引用它，别另抄数字）。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, appendFileSync, writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

import { PYTHON_MIN_VERSION } from "../ci/ci-env-probe.mjs";
import {
  UpgradeCheckIntervalHours,
  compareVersions,
  saveUpgradeState,
  upgradeCheckDue,
} from "./comfy-cli-upgrade-state.mjs";
import { runGateStep, whichCommand } from "../launcher-core/shell.mjs";
import { parseEnvFile } from "./env-preflight.mjs";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "..", "..");
const PYTHON_MIN_TEXT = `${PYTHON_MIN_VERSION[0]}.${PYTHON_MIN_VERSION[1]}`;

const LogDir = path.join(ROOT, "log", "tools");
const RunDir = path.join(ROOT, "run");
const LogFile = path.join(LogDir, "comfy-cli-setup.log");
const StatusFile = path.join(RunDir, "comfy-cli-setup.json");
const VenvDir = path.join(ROOT, "python-venv", "comfy-cli");

const isWin = process.platform === "win32";
const VenvPy = isWin
  ? path.join(VenvDir, "Scripts", "python.exe")
  : path.join(VenvDir, "bin", "python");

const STEP_TIMEOUT_DEFAULT_MS = 900_000;

/* ── PyPI 源（ISSUE #6217）────────────────────────────────────────────
 * 两台机器直连 pypi.org 连 1800s 都装不上一个 comfy-cli（超时日志在
 * log/tools/comfy-cli-setup.log），根因是网络层。镜像进仓：默认给清华
 * TUNA，所有人跑 `doctor:env --fix` 直接受益，不靠每人先配机器；
 * `PIP_INDEX_URL`（进程环境变量优先，其次 `.env`）可换源，显式给
 * `https://pypi.org/simple` 即回官方。 */

const PIP_INDEX_ENV_KEY = "PIP_INDEX_URL";
const DEFAULT_PIP_INDEX_URL = "https://pypi.tuna.tsinghua.edu.cn/simple";

/**
 * 解析本仓 `.env` 里的一个键（走 `env-preflight` 那同一条最小解析，不引第二份）。
 *
 * @param {string} file
 * @param {string} key
 * @returns {string | null} 键不存在或值为空串时 null
 */
function readEnvKey(file, key) {
  if (!existsSync(file)) {
    return null;
  }
  const value = parseEnvFile(readFileSync(file, "utf8")).get(key);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** 本轮 pip 用的 PyPI 源。取值链：进程环境变量 `PIP_INDEX_URL` > `.env` 同名键 >
 *  仓内默认镜像；`source` 一起返回 —— 日志与窗口要念「用了哪个源、为什么」，
 *  慢或失败时才能看出是不是源的问题。
 *
 * @param {{ env?: Record<string, string | undefined>, envFile?: string }} [options] `env` 缺省取 `process.env`；
 *        注入形状不绑 NodeJS.ProcessEnv（测试喂部分键的对象不该被必填键卡住）
 * @returns {{ url: string, source: "环境变量" | ".env" | "仓内默认" }}
 */
export function pipIndexUrl(options = {}) {
  const env = options.env ?? process.env;
  const envFile = options.envFile ?? path.join(ROOT, ".env");
  const fromProcess = env[PIP_INDEX_ENV_KEY];
  if (typeof fromProcess === "string" && fromProcess.trim() !== "") {
    return { url: fromProcess.trim(), source: "环境变量" };
  }
  const fromFile = readEnvKey(envFile, PIP_INDEX_ENV_KEY);
  if (fromFile !== null) {
    return { url: fromFile, source: ".env" };
  }
  return { url: DEFAULT_PIP_INDEX_URL, source: "仓内默认" };
}

/** pip 网络调用的源参数（`-i <url>`）；本地操作（`pip show` / `-c import`）不收。
 * @param {{ env?: Record<string, string | undefined>, envFile?: string }} [options] 与 {@link pipIndexUrl} 同参
 * @returns {string[]} */
export function pipIndexArgs(options = {}) {
  return ["-i", pipIndexUrl(options).url];
}

/** 按行追加到本次运行的日志（写失败不改主流程结论）。
 *
 * @param {string} level
 * @param {string} message
 */
function writeLog(level, message) {
  const ts = new Date().toTimeString().slice(0, 8);
  try {
    mkdirSync(LogDir, { recursive: true });
    appendFileSync(LogFile, `[${ts}] [${level}] ${message}\n`, "utf8");
  } catch {
    /* 日志写入失败不影响主流程 */
  }
}

/** done 形态收口：话术各异，收尾形状同一。 @param {string} message */
function finishReady(message) {
  writeStatus("done", message, { done: true });
}

/** 进度快照（启动器读的是一份 JSON，不是日志）。
 *
 * @param {string} phase
 * @param {string} message
 * @param {{done?: boolean, failed?: boolean}} [flags]
 */
function writeStatus(phase, message, { done = false, failed = false } = {}) {
  try {
    mkdirSync(RunDir, { recursive: true });
    writeFileSync(
      StatusFile,
      JSON.stringify({
        phase,
        message,
        done,
        error: failed,
        updated_at: new Date().toISOString(),
      }),
      "utf8",
    );
  } catch {
    /* 状态写入失败不影响主流程 */
  }
}

/** 双击窗口的进度回显：完整明细在 log/tools/comfy-cli-setup.log，窗口只念
 *  「走到哪一步、用了多久、卡住时下一步做什么」——静默等 30 分钟和挂死长得一样。
 *
 * @param {string} message */
function sayConsole(message) {
  process.stdout.write(`[setup-comfy-cli-venv] ${message}\n`);
}

/** 跑一步子进程。**默认 stdio 直通窗口**（长耗时网络步：pip 下载进度实时可见，卡住能看出卡在哪行）；
 *  要解析输出的本地步（`pip show` / `pip index versions`）显式传 `{ stream: false }` 走捕获档
 *  （maxBuffer 给足 —— pip 的输出很容易超 1MB）。
 *
 * @param {string} label
 * @param {string} file
 * @param {string[]} args
 * @param {number} [timeoutMs]
 * @param {{ stream?: boolean }} [flags]
 * @returns {{ ok: boolean, stdout: string, stderr: string }}
 */
function runStep(label, file, args, timeoutMs = STEP_TIMEOUT_DEFAULT_MS, { stream = true } = {}) {
  const budgetSec = Math.round(timeoutMs / 1000);
  const startedAt = Date.now();
  writeLog("STEP", label);
  writeLog("INFO", `> ${file} ${args.join(" ")}`);
  sayConsole(`${label}：执行中（预算最长 ${budgetSec}s；明细见 log/tools/comfy-cli-setup.log）…`);
  const r = spawnSync(file, args, {
    cwd: ROOT,
    ...(stream ? { stdio: "inherit" } : { encoding: "utf8" }),
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
  });
  const spentSec = Math.round((Date.now() - startedAt) / 1000);
  /* `spawnSync` 把 `error` 声明成 `Error`，而「超时 / 起不来」带的是 ErrnoException
   * —— 那一句 `ETIMEDOUT` 只能从 `.code` 上读到。**运行期守卫收窄**，不走类型断言
   * （`no-unsafe-type-assertion`：ErrnoException 比 Error 窄，cast 是不安全形态）。 */
  const spawnError = r.error;
  if (typeof spawnError === "object" && "code" in spawnError && spawnError.code === "ETIMEDOUT") {
    writeLog("ERROR", `${label} 超时（${budgetSec}s）`);
    sayConsole(
      `${label}：超时（${budgetSec}s 未返回）—— 多为网络问题；可换 PyPI 源重试` +
        `（PIP_INDEX_URL 环境变量或 .env 同名键，官方源给 https://pypi.org/simple）。`,
    );
    return { ok: false, stdout: "", stderr: "" };
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底：文档声明恒有值，起不来的子进程实测给 undefined
  const stdout = String(r.stdout ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 同上（stderr 同形）
  const stderr = String(r.stderr ?? "");
  if (stdout.trim()) {
    writeLog("INFO", stdout.trim());
  }
  if (stderr.trim()) {
    writeLog("WARN", stderr.trim());
  }
  if (r.status !== 0) {
    writeLog("ERROR", `${label} 失败（exit=${r.status ?? "?"}）`);
    sayConsole(
      `${label}：失败（exit=${r.status ?? "?"}，用时 ${spentSec}s）—— 详见上方输出与日志。`,
    );
    return { ok: false, stdout, stderr };
  }
  writeLog("OK", `${label} 完成`);
  sayConsole(`${label}：完成（用时 ${spentSec}s）。`);
  return { ok: true, stdout, stderr };
}

/** venv 里的模块可导入性探测（comfy_cli / comfy_mcp 共用一条 spawn 口径）。
 * @param {string} moduleName */
function canImportInVenv(moduleName) {
  if (!existsSync(VenvPy)) {
    return false;
  }
  const r = spawnSync(VenvPy, ["-c", `import ${moduleName}`], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 120_000,
    windowsHide: true,
  });
  return r.status === 0;
}

/** 确保 comfy-mcp 就位（幂等：已可导入则零副作用）。venv 首建与「已就绪」两条
 * 路径都会走到 —— 只装不升（升级节奏仍归 comfy-cli 那套节流）。缺 comfy-mcp
 * 只影响工作区 MCP 服务器，不影响工作流执行，所以安装失败记日志 + 给出可复制
 * 的手工命令后继续，不阻断启动。
 *
 * @returns {boolean} 结束时 comfy-mcp 是否可用
 */
function ensureComfyMcpInstalled() {
  if (canImportInVenv("comfy_mcp")) {
    writeLog("OK", "comfy-mcp 已就绪");
    return true;
  }
  writeStatus("pip", "正在安装 comfy-mcp（工作区 MCP 用）…");
  const ok = runStep(
    "安装 comfy-mcp",
    VenvPy,
    ["-m", "pip", "install", ...pipIndexArgs(), "comfy-mcp"],
    1_800_000,
  ).ok;
  if (ok) {
    writeLog("OK", "comfy-mcp 安装完成");
    return true;
  }
  writeLog(
    "ERROR",
    "comfy-mcp 安装失败 —— 工作区 MCP 服务器 comfy-mcp 将不可用（不影响工作流执行）",
  );
  const pipCmd = isWin
    ? `${String.raw`python-venv\comfy-cli\Scripts\python.exe -m pip install`} ${pipIndexArgs().join(" ")} comfy-mcp`
    : `python-venv/comfy-cli/bin/python -m pip install ${pipIndexArgs().join(" ")} comfy-mcp`;
  process.stderr.write(
    `[setup-comfy-cli-venv] comfy-mcp 安装失败，工作区 MCP（comfy-mcp）将不可用；` +
      `可手工执行：${pipCmd}\n`,
  );
  return false;
}

function getInstalledComfyCliVersion() {
  const r = runStep(
    "读取已安装的 comfy-cli 版本",
    VenvPy,
    ["-m", "pip", "show", "comfy-cli"],
    120_000,
    { stream: false },
  );
  if (!r.ok) {
    return null;
  }
  return /^Version:\s*(?<version>\S+)/m.exec(r.stdout)?.groups?.["version"] ?? null;
}

function getLatestComfyCliVersion() {
  const r = runStep(
    "查询 comfy-cli 最新版本",
    VenvPy,
    ["-m", "pip", "index", "versions", ...pipIndexArgs(), "comfy-cli"],
    180_000,
    { stream: false },
  );
  if (!r.ok) {
    // 离线 / PyPI 不可达是常态而非故障：保持已安装版本，不阻断启动
    writeLog("WARN", "查询 comfy-cli 最新版本失败，跳过升级检查（离线或 PyPI 不可达）");
    return null;
  }
  return /^comfy-cli\s*\((?<version>[^)]+)\)/m.exec(r.stdout)?.groups?.["version"] ?? null;
}

/** 版本号逐段比（非数字段退回字符串序 —— PyPI 上带后缀的版号走的就是那一支）。
 *
 * @param {string} left
 * @param {string} right
 * @returns {number}
 */
/** 在 PATH 上找可用的基础 Python（python / python3 / py 启动器）。 */
function findBasePython() {
  for (const name of ["python", "python3", "py"]) {
    const candidate = whichCommand(name);
    if (candidate) {
      return { name, path: candidate };
    }
  }
  return null;
}

/** POSIX 上 `python3 -m venv` 缺 ensurepip 时的可复制指引（#2197 定的口径：
 * 不静默安装 —— 装系统包要 sudo，不是脚本该做的事；与 Windows 侧「人装
 * Python」对称）。 */
function printPosixVenvGuide() {
  const lines = [
    "[setup-comfy-cli-venv] 创建虚拟环境失败 —— POSIX 上 `python3 -m venv` 依赖",
    "[setup-comfy-cli-venv] 系统 的 ensurepip（Debian/Ubuntu 系在单独的 python3-venv 包里）。",
    "[setup-comfy-cli-venv] 可复制的安装指引（选你的发行版 / 包管理器）：",
    "[setup-comfy-cli-venv]   Debian/Ubuntu: sudo apt install python3-venv python3-pip",
    "[setup-comfy-cli-venv]   Fedora:        sudo dnf install python3-pip",
    "[setup-comfy-cli-venv]   Arch:          sudo pacman -S python-pip",
    "[setup-comfy-cli-venv]   macOS(brew):   brew install python",
    "[setup-comfy-cli-venv] 装好后重跑本脚本：node scripts/devtools/setup-comfy-cli-venv.mjs",
  ];
  for (const line of lines) {
    process.stdout.write(`${line}\n`);
  }
}

/** 主流程。返回退出码。 */
function main() {
  const force = process.argv.includes("--force") || process.argv.includes("-f");
  writeLog("INFO", "=== comfy-cli 环境检查开始 ===");
  const index = pipIndexUrl();
  writeLog(
    "INFO",
    `PyPI 源：${index.url}（出处：${index.source}；换源：PIP_INDEX_URL 环境变量或 .env 同名键，` +
      `官方源给 https://pypi.org/simple）`,
  );
  sayConsole(`本轮 PyPI 源：${index.url}（出处：${index.source}）`);

  if (existsSync(VenvPy) && canImportInVenv("comfy_cli")) {
    const installed = getInstalledComfyCliVersion();
    writeLog("INFO", `comfy-cli 环境已就绪：${VenvPy}（v${installed ?? "?"}）`);
    // ISSUE #4521：旧检出的 venv 里可能没有 comfy-mcp，就绪路径同样补齐
    ensureComfyMcpInstalled();

    if (!upgradeCheckDue(force)) {
      writeLog(
        "OK",
        `距上次升级检查不足 ${UpgradeCheckIntervalHours}h，跳过（立即检查：加 --force）`,
      );
      finishReady(`comfy-cli 环境已就绪（v${installed ?? "?"}）`);
      return 0;
    }

    const latest = getLatestComfyCliVersion();
    if (!latest) {
      writeLog("WARN", `未取到最新版本，保持已安装版本 ${installed ?? "?"}`);
      finishReady(`comfy-cli 环境已就绪（v${installed ?? "?"}）`);
      return 0;
    }

    if (compareVersions(installed ?? "0", latest) >= 0) {
      writeLog("OK", `comfy-cli 已是最新版（${installed}）`);
      saveUpgradeState(installed ?? "", latest);
      finishReady(`comfy-cli 环境已就绪（v${installed}）`);
      return 0;
    }

    writeLog("WARN", `comfy-cli 有新版本：${installed} → ${latest}，开始升级`);
    writeStatus("upgrade", `正在升级 comfy-cli（${installed} → ${latest}）…`);
    const up = runStep(
      "升级 comfy-cli",
      VenvPy,
      ["-m", "pip", "install", ...pipIndexArgs(), "--upgrade", "comfy-cli"],
      1_800_000,
    );
    if (up.ok) {
      const after = getInstalledComfyCliVersion();
      writeLog("OK", `comfy-cli 升级完成：${installed} → ${after}`);
      saveUpgradeState(after ?? "", latest);
      finishReady(`comfy-cli 已升级至 v${after ?? "?"}`);
      return 0;
    }
    // 升级失败不阻断：venv 仍在，旧版本可继续工作，下次启动再试
    writeLog("ERROR", `comfy-cli 升级失败，继续使用已安装版本 ${installed}`);
    saveUpgradeState(installed ?? "", latest);
    finishReady(`comfy-cli 升级失败，继续使用 v${installed ?? "?"}（详见日志）`);
    return 0;
  }

  if (!existsSync(VenvPy)) {
    writeLog("WARN", `未找到虚拟环境，准备创建：${VenvPy}`);
    writeStatus("venv", "正在创建 comfy-cli 虚拟环境…");

    const basePy = findBasePython();
    if (!basePy) {
      writeLog("ERROR", "未找到 Python，无法创建虚拟环境");
      writeStatus("error", `未找到 Python，请先安装 Python ${PYTHON_MIN_TEXT}+`, { failed: true });
      process.stderr.write(
        `[setup-comfy-cli-venv] 未找到 Python —— 本仓下限 Python ${PYTHON_MIN_TEXT}` +
          `（唯一定义：scripts/ci/ci-env-probe.mjs 的 PYTHON_MIN_VERSION）。\n`,
      );
      return 1;
    }
    if (!pythonMeetsFloor(basePy.path)) {
      writeStatus("error", `基础 Python 低于本仓下限 Python ${PYTHON_MIN_TEXT}+`, { failed: true });
      return 1;
    }
    writeLog("INFO", `使用基础 Python：${basePy.path}`);

    // py.exe 启动器需要显式 -3 才会选 Python 3
    const venvArgs =
      isWin && path.basename(basePy.path).toLowerCase() === "py.exe"
        ? ["-3", "-m", "venv", VenvDir]
        : ["-m", "venv", VenvDir];

    const created = runStep("创建虚拟环境", basePy.path, venvArgs, 300_000);
    if (!created.ok) {
      if (!isWin) {
        printPosixVenvGuide();
      }
      writeStatus("error", "创建虚拟环境失败，详见 log/tools/comfy-cli-setup.log", {
        failed: true,
      });
      return 1;
    }
  }

  writeStatus("pip", "正在安装 comfy-cli（首次较慢）…");

  if (
    !runStep(
      "升级 pip",
      VenvPy,
      ["-m", "pip", "install", ...pipIndexArgs(), "--upgrade", "pip"],
      600_000,
    ).ok
  ) {
    writeStatus("error", "升级 pip 失败，详见 log/tools/comfy-cli-setup.log", {
      failed: true,
    });
    return 1;
  }

  if (
    !runStep(
      "安装 comfy-cli",
      VenvPy,
      ["-m", "pip", "install", ...pipIndexArgs(), "comfy-cli"],
      1_800_000,
    ).ok
  ) {
    writeStatus("error", "安装 comfy-cli 失败，详见 log/tools/comfy-cli-setup.log", {
      failed: true,
    });
    return 1;
  }

  // comfy-mcp 与 comfy-cli 同批就位（工作区 MCP 服务器 `comfy-mcp` 依赖它，#4521）
  ensureComfyMcpInstalled();

  // 刚装上的就是最新版，记录一次检查时间，避免下次启动立刻再查一遍
  saveUpgradeState(getInstalledComfyCliVersion() ?? "", "");

  writeLog("OK", `comfy-cli 环境已就绪：${VenvPy}`);
  writeStatus("done", "comfy-cli 环境已就绪", { done: true });
  return 0;
}

/** 基础 Python 是否达到本仓下限（判据与话术同源：ci-env-probe.mjs 的唯一实现）。
 *
 * @param {string} pythonPath
 * @returns {boolean}
 */
function pythonMeetsFloor(pythonPath) {
  const r = runGateStep(pythonPath, ["--version"], {
    timeoutMs: 30_000,
    echo: false, // 版本串从 stdout/stderr 解析，回显不得掺入
  });
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const m = /Python\s+(?<major>\d+)\.(?<minor>\d+)(?:\.(?:\d+))?/.exec(out);
  if (!m) {
    writeLog(
      "WARN",
      `基础 Python 版本读不出来（${out.trim().slice(0, 80)}）—— 按「不知道」放行，交给环境前提探针裁决`,
    );
    return true;
  }
  const [maj, min] = PYTHON_MIN_VERSION;
  const ok =
    Number(m.groups?.["major"]) > maj ||
    (Number(m.groups?.["major"]) === maj && Number(m.groups?.["minor"]) >= min);
  if (!ok) {
    writeLog(
      "ERROR",
      `基础 Python ${m.groups?.["major"]}.${m.groups?.["minor"]} 低于本仓下限 ${PYTHON_MIN_TEXT}（唯一定义：scripts/ci/ci-env-probe.mjs）`,
    );
  }
  return ok;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(main());
}
