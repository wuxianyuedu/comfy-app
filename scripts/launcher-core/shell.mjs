#!/usr/bin/env node
// 子进程拉起（跨平台启动编排用）。
//
// 两条硬约束（AGENTS 硬规则 3、§3.1）：
//   1. POSIX 上必须**自建进程组**（`detached: true`）——否则子进程与编排器同组，
//      回收会命中「与调用者同组禁走组路径」的防自杀判据、退化成单杀 leader，
//      其下的 pnpm / next / turbopack worker 三层全部残留成孤儿。
//   2. 不经 shell 解释器（`shell: false`）：多一层 `cmd /C` / `sh -c` 就多一层
//      中转进程，也让「谁是组长」变得不确定。

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";

import procStats from "../lib/proc/stats.cjs";
import { echoCommandLine } from "./command-echo.mjs";
import { abortedAdvice, classifyOutcome } from "./shell-outcomes.mjs";

export { abortedAdvice, classifyOutcome };
const { noteSpawn } = procStats;

/* ── 可执行形态的判据：**不在本文件实现**（唯一实现在 src/lib/process）──────────
 *
 * `isWindows` / `whichCommand` / `executableExts` / `executableKind` /
 * `usableCommand` / `powershellHost` / `commandInvocation` / `pnpmInvocation`
 * 的实现在 `src/lib/process/executable-resolve.ts`。
 *
 * 为什么搬过去（ISSUE #1327）：同一个坑在应用内控制台又踩了一次 ——
 * `src/lib/console/console-run.ts` 直接 `spawn("pnpm")`，在 Windows 上回
 * 「无法启动命令：spawn pnpm ENOENT」，而本文件早已把「怎么起才起得来」判清楚了。
 * 判据只能有一份（硬规则 24 / §12.12），所以下沉到 `src/lib/process`，两侧都
 * import 它；这里只 re-export，既有调用方与用例的导入路径一字不变。
 *
 * **为什么 `.mjs` 能静态 import `.ts`**：Node 24（`.nvmrc` 钉死的版本）默认开启
 * TypeScript 类型擦除，不需要 `tsx`、不需要构建步骤。这是本文件能用上那份唯一
 * 实现的机械前提 —— 换 Node 大版本时先看这里。
 * 被搬走的函数带类型注解（`.mjs` 调用方不受影响，Node 擦掉注解后就是普通 JS）。 */
import {
  commandInvocation,
  executableExts,
  executableKind,
  isWindows,
  powershellHost,
  usableCommand,
  whichCommand,
} from "../../src/lib/process/executable-resolve.ts";
/* `pnpmInvocation` 住在同目录的 `pnpm-resolve.ts`（`executable-resolve.ts` 不再转出它，
 * 否则两份模块互相 import 成环）。两者都是跨宿主叶子，`.ts` 扩展名同样必写。 */
import { pnpmInvocation } from "../../src/lib/process/pnpm-resolve.ts";

/* 本文件自己也要用其中几个（`spawnInGroup` 的 `isWindows`、`runPnpmSync` 的
 * `pnpmInvocation`），所以上面是**真 import** 而不是 `export … from`
 * （后者不引入本地绑定，用了就是 `ReferenceError: isWindows is not defined`）。
 * 这一行再把它们原样转出去，保持既有调用方与用例的导入路径不变。 */
export {
  commandInvocation,
  executableExts,
  executableKind,
  isWindows,
  powershellHost,
  pnpmInvocation,
  usableCommand,
  whichCommand,
};

/**
 * 起一个子进程并**单独建进程组**（POSIX）。
 *
 * @param {{ command: string, args?: string[], cwd?: string, env?: NodeJS.ProcessEnv,
 *           stdoutFile?: string, stderrFile?: string, platform?: NodeJS.Platform }} spec
 * @returns {import("node:child_process").ChildProcess}
 */
export function spawnInGroup({
  command,
  args = [],
  cwd = process.cwd(),
  env = process.env,
  stdoutFile,
  stderrFile,
  platform = process.platform,
}) {
  // 起之前先把命令行打出来：长驻服务一旦起来就接管终端（或把输出重定向进日志），
  // 事后没人看得出当时跑的是哪条命令；`>>>` 一行留在编排日志里即可对照时间线。
  echoCommandLine(command, args);
  /** @type {import("node:child_process").StdioOptions} */
  let stdio = "inherit";
  if (stdoutFile && stderrFile) {
    const outFd = fs.openSync(stdoutFile, "a");
    const errFd = fs.openSync(stderrFile, "a");
    stdio = ["ignore", outFd, errFd];
    const child = spawn(command, args, {
      cwd,
      env,
      stdio,
      // POSIX：自建进程组（setsid 语义），收尾可整组回收；
      // Windows：detached 会另开控制台窗口且无组语义，回收走 taskkill /T。
      detached: !isWindows(platform),
      windowsHide: true,
      shell: false,
    });
    noteSpawn(command, args);
    // 父进程这一侧的文件描述符副本已交给子进程，立刻关掉，
    // 否则「启动器退出后日志文件仍被锁」会伪装成「文件被占用」。
    fs.closeSync(outFd);
    fs.closeSync(errFd);
    return child;
  }
  const child = spawn(command, args, {
    cwd,
    env,
    stdio,
    detached: !isWindows(platform),
    windowsHide: true,
    shell: false,
  });
  noteSpawn(command, args);
  return child;
}

/**
 * 「项目根 / 载荷根」的判据：必须是**已规范化的绝对路径**。
 *
 * 这两类根只来自模块自身位置（`import.meta.dirname`），不接受 env / argv / 配置；
 * 但一旦上游把它换成相对路径或未归一化的串，`spawn` 的 `cwd` 就会落到一个**和调用方
 * 以为的不是同一个目录**的地方（ISSUE #3327 要收窄的正是这条）。这里显式拒绝，
 * 而不是让 `path.*` 静默归一化——非法值要在第一跳就看得见。
 *
 * @param {unknown} root 待校验的根
 * @param {string} [label] 报错时的称呼（「standalone 应用根」这类）
 * @returns {string} 原值（校验通过）
 */
export function assertAbsoluteRoot(root, label = "根") {
  const value = typeof root === "string" ? root : "";
  if (value.trim() === "" || value !== value.trim()) {
    throw new Error(`${label}必须是路径字符串（收到 ${JSON.stringify(root)}）`);
  }
  if (!path.isAbsolute(value)) {
    throw new Error(`${label}必须是绝对路径：${value}`);
  }
  if (value !== path.normalize(value)) {
    throw new Error(`${label}必须是已规范化的路径（收到 ${value}）`);
  }
  return value;
}

/**
 * 「能进 `spawn` 参数数组的入口」判据：返回**根下的绝对落点**，供存在性检查；
 * 真正传给 `spawn` 的参数仍是调用方写死的相对入口（常量）。
 *
 * 为什么参数位置只留常量（ISSUE #3327）：`spawn` 的 `command` / `args` 会进 OS 的
 * 命令行。本仓要起的入口本来就是「根 + 写死的载荷内路径」；把**变量部分**留在
 * `cwd` 里、`args` 只留常量，注入面就从「任意绝对路径」收窄成「几个写死的文件名」，
 * 变量根再经 {@link assertAbsoluteRoot} 与越界判据才允许使用。
 *
 * 拒绝形态：空值 / 两端空白 / 绝对路径（含 Windows 盘符与 UNC）/ `.`、`..`、空段，
 * 以及任何拼出来越出根的结果。合法值（`server.js`、`scripts/executor-host.mjs`）
 * 的落点与 `path.join(root, entry)` 逐字同值，正常路径行为不变。
 *
 * @param {unknown} root 已校验的根（见 {@link assertAbsoluteRoot}）
 * @param {string} relEntry 写死的相对入口（载荷内路径）
 * @param {string} [label] 报错时的称呼
 * @returns {string} 入口的绝对落点
 */
export function resolveSpawnTarget(root, relEntry, label = "spawn 入口") {
  const base = assertAbsoluteRoot(root, `${label}的根`);
  const value = typeof relEntry === "string" ? relEntry : "";
  if (value.trim() === "" || value !== value.trim()) {
    throw new Error(`${label}必须是写死的相对路径（收到 ${JSON.stringify(relEntry)}）`);
  }
  if (path.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw new Error(`${label}不接受绝对路径：${value}`);
  }
  const segments = value.split(/[\\/]+/u);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`${label}不接受父级跳转或空段：${value}`);
  }
  const target = path.join(base, ...segments);
  const rel = path.relative(base, target);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`${label}越出了根：${value}`);
  }
  return target;
}

/**
 * 同步跑一个命令（`shell: false`，参数按字面量传递，不做引号解析）。
 *
 * @param {string} command @param {string[]} [args]
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number, stdio?: "pipe"|"inherit"|"ignore" }} [options]
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number | null }}
 *   `stdout` / `stderr` 声明成 `string | undefined`：`spawnSync` 起不来时（ENOENT / 超时）
 *   这两个字段**实测就是 `undefined`**，而 `@types/node` 按 `encoding` 把它们写成 `string`
 *   —— 下面那两处 `?? ""` 是给运行时兜的，不是给编译器兜的（§5.10 第①格）。
 */
export function runSync(
  command,
  args = [],
  { cwd, env, timeoutMs = 600_000, stdio = "pipe" } = {},
) {
  // 回显与真正 spawn 的是同一个 (command, args)：跑起来之前先留一行证据。
  echoCommandLine(command, args);
  const startedAt = performance.now();
  const result =
    /** @type {{ status: number | null, stdout?: string, stderr?: string, error?: NodeJS.ErrnoException }} */ (
      spawnSync(command, args, {
        cwd,
        env,
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
        shell: false,
        stdio: stdio === "pipe" ? ["ignore", "pipe", "pipe"] : stdio,
      })
    );
  noteSpawn(command, args, {
    ms: Math.round(performance.now() - startedAt),
    status: result.status ?? null,
    timedOut: result.error?.code === "ETIMEDOUT",
  });
  return {
    ok: result.status === 0,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    status: result.status ?? null,
  };
}

/** 门禁判据子进程的**缺省墙钟预算**。与 `runSync` / `runNodeScript` 的现值对齐；
 *  已知长档（cargo test 冷编译这类）由调用方显式给更大预算，缺省值不迁就最长档。 */
export const GATE_STEP_DEFAULT_BUDGET_MS = 600_000;

/**
 * 复算整体的墙钟预算（ISSUE #4448 / #4889）。默认 600s 兜「无限挂死」那一形；
 * 共享机上 type-aware oxlint / eslint healthy-but-slow 时 600s 会把「慢到没跑完」
 * 压成 exit 2（没结论），给一条**显式**抬预算的出口，不偷偷改默认值。
 *
 * 入参是环境变量原值；不设 / 空串回默认，非法值回 `null` 让入口退 2 并点名
 * （静默回落 = 以为抬了其实没抬，正是本仓反复钉的假绿形状）。
 * 唯一实现搬到这里（ISSUE #4889）：`premerge-proof.mjs` 与 `ship-exec.mjs` 从此处
 * 取同一份，不再出现第二套解析。
 * @param {string | undefined} raw
 * @returns {number | null}
 */
export function recomputeTimeoutMs(raw) {
  if (raw === undefined || raw === "") {
    return 600_000;
  }
  const n = Number(raw);
  /* 太短的预算只会把正常的重档复算一律判成「没跑起来」，不许设。 */
  if (!Number.isInteger(n) || n < 60_000) {
    return null;
  }
  return n;
}

/**
 * 单格判据的墙钟预算（ISSUE #4889）：显式抬了整体复算预算时，单格**同步抬到同一个值**
 * （因此恒 ≤ 整体预算，不会出现单格比整体还长）；未设 / 非法值回 600s 缺省 ——
 * 非法值由 `recomputeTimeoutMs` 的入口退 2 并点名，这里不再另判一次。
 *
 * 为什么放在 `runGateStep` 的缺省参数里：复算的 48 条判据各自经这里起子进程，
 * 而 `COMFY_PREMERGE_TIMEOUT_MS` 只罩**整个**复算子进程（premerge-proof），
 * 单格仍吃写死的 600s —— 实测 eslint 601.3s 被砍成「没跑起来」，抬整体预算救不了。
 * @param {Record<string, string | undefined>} [env]
 * @returns {number}
 */
export function gateStepBudgetMs(env = process.env) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  return recomputeTimeoutMs(env?.["COMFY_PREMERGE_TIMEOUT_MS"]) ?? GATE_STEP_DEFAULT_BUDGET_MS;
}

/**
 * 门禁判据子进程的统一同步执行器（ISSUE #4601）。
 *
 * 为什么要有它：门禁/钩子链上 128 处 `spawnSync` 只有约 25 处带超时，任何一格
 * 挂死（杀软扫描锁文件 / 网络悬挂 / 子进程等 stdin）都会把本地提交无限卡住——
 * CI 侧有 stage 墙钟，本地此前没有任何兜底。这里把「预算 + 三态收场」收成
 * 一个入口，与 {@link runSync} / `runPnpmSync` / `runNodeScript` 同一机制族
 * （`spawnSync` 的 `timeout` 到点由 Node 砍掉直接子进程）。
 *
 * **已知边界（与既有 runSync 族同一档）**：`spawnSync` 拿不到子进程 pid，
 * 预算到点砍的是**直接子进程**；孙进程的整树回收（硬规则 3 的 `killProcessTree`）
 * 在这个同步形态下没有落点——真需要整树收尾的长跑应走编排器的异步路径
 * （`spawnInGroup` + `reap-process`）。门禁子进程（vitest/tsc/cargo）的被杀
 * 孙进程会随 IPC 通道断开自行退出，实测不攒永久孤儿。
 *
 * 收场判读复用 {@link classifyOutcome}：`outcome === "aborted"` = 这一格**没判成**
 * （起不来 / 被预算砍 / 被信号打死），话术拼 {@link abortedAdvice}——按「未校验 ≠ 红」
 * 口径落 2，不许记成判据失败、也不许静默放行成绿（§13.6.4.1）。
 *
 * @param {string} command 已解析好的可执行件（`process.execPath` / `pnpmInvocation`
 *   的 command / `git`）
 * @param {string[]} [args]
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv,
 *           timeoutMs?: number, stdio?: import("node:child_process").StdioOptions,
 *           maxBuffer?: number, echo?: boolean, encoding?: "utf8" | "buffer",
 *           input?: string | Buffer | undefined }} [options] `echo` 缺省 true
 *   （跑之前留一行命令行证据）；**聚合子进程输出做机器解析的调用点**（premerge
 *   的 --json、base-check 的逐段读数、ship 的 cnb JSON）给 `echo: false`——
 *   回显落在父进程自己的 stdout，混进读数就会破掉「输出必须是可解析 JSON」的契约。
 *   `input` 是喂给子进程 stdin 的数据（`spawnSync` 原样透传；#4679 迁移
 *   affected-launch-changed-list 时补的口，此前只有裸 `spawnSync` 能给）。
 * @returns {{ ok: boolean, status: number | null, signal: NodeJS.Signals | null,
 *             error: NodeJS.ErrnoException | null, errorCode: string | null,
 *             timedOut: boolean, timeoutMs: number, stdout: string, stderr: string,
 *             stdoutBytes: Buffer, stderrBytes: Buffer,
 *             outcome: "ran" | "aborted", command: string, args: string[] }}
 */
export function runGateStep(
  command,
  args = [],
  {
    cwd,
    env,
    timeoutMs = gateStepBudgetMs(env ?? process.env),
    stdio = "pipe",
    maxBuffer,
    echo = true,
    input,
    encoding = "utf8",
  } = {},
) {
  // 回显与真正 spawn 的是同一个 (command, args)：跑起来之前先留一行证据。
  if (echo) {
    echoCommandLine(command, args);
  }
  /* 二进制档（`encoding: "buffer"`）下 `stdout` / `stderr` 是 `Buffer` —— 那份断言只对
   * 文本档成立，所以两种形态分开收窄（ISSUE #5560 加的那一档见下条注释）。 */
  const startedAt = performance.now();
  const result = /** @type {import("node:child_process").SpawnSyncReturns<string | Buffer>} */ (
    spawnSync(command, args, {
      cwd,
      env,
      /* `encoding: "buffer"`（ISSUE #5560）：`git archive` 那一类**二进制** stdout 被按
       * utf8 解一次就再也回不去了（实测：解出来的 tar 连 `tar` 自己都认不出）。这一档
       * 缺省仍是 `"utf8"`，与从前逐字一致；`stdout` / `stderr` 在下面统一 `String(…)`，
       * 缓冲区按 utf8 读回 —— 文本消费者看到的字节一字不变。 */
      encoding: encoding === "buffer" ? "buffer" : "utf8",
      timeout: timeoutMs,
      windowsHide: true,
      shell: false,
      ...(maxBuffer === undefined ? {} : { maxBuffer }),
      ...(input === undefined ? {} : { input }),
      /* `input` 只有在 stdin 是管道时才真的送达子进程：缺省的 ["ignore","pipe","pipe"]
       * 会把 stdin 设成 ignore，喂进去的数据被丢（#4679 现场：--changed-stdin 读到
       * 空改动面，两个不同的人面数出同一份清单）。给了 input 就整段用 "pipe"。 */
      stdio: stdio === "pipe" ? (input === undefined ? ["ignore", "pipe", "pipe"] : "pipe") : stdio,
    })
  );
  /* `SpawnSyncReturns.error` 按 `Error` 声明，但运行时是带 `code` 的
   * `ErrnoException`（ENOENT / ETIMEDOUT…）——按 Node 文档收窄一次。 */
  const spawnError = /** @type {NodeJS.ErrnoException | undefined} */ (result.error);
  const errorCode = spawnError?.code ?? null;
  noteSpawn(command, args, {
    ms: Math.round(performance.now() - startedAt),
    status: result.status ?? null,
    timedOut: errorCode === "ETIMEDOUT",
  });
  /* 二进制档：stdout / stderr 是 `Buffer`。两路都挂 `text`（utf8 读回，文本消费者的
   * 既有读数一字不变）与 `bytes`（原字节，只给真要字节的那一处用 —— 目前是
   * `git archive` 的 tar 流）。挂在自己的返回值上而不是改 `stdout` 的类型：几十个
   * 调用点都在把 `stdout` 当字符串用，改类型等于同时改它们。 */
  /**
   * @param {string | Buffer | null | undefined} v
   * @returns {Buffer}
   */
  const asBytes = (v) => (typeof v === "string" ? Buffer.from(v, "utf8") : (v ?? Buffer.alloc(0)));
  return {
    ok: result.status === 0,
    status: result.status ?? null,
    stdoutBytes: asBytes(result.stdout),
    stderrBytes: asBytes(result.stderr),
    signal: result.signal ?? null,
    error: result.error ?? null,
    errorCode,
    timedOut: errorCode === "ETIMEDOUT",
    timeoutMs,
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    stdout: String(result.stdout ?? ""),
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
    stderr: String(result.stderr ?? ""),
    outcome: classifyOutcome(result),
    command,
    args,
  };
}

/**
 * 「这一串参数在 PowerShell 宿主那一跳会被切开」的形状 —— **本机逐形状实测**出来的边界：
 *
 * | 参数形态                        | 到达程序时               |
 * | ------------------------------- | ------------------------ |
 * | `--out=C:\dir\a.xml`            | `--out=C` + `\dir\a.xml` |
 * | `--out=C:/dir/a.xml`            | `--out=C` + `/dir/a.xml` |
 * | `--out=./C:\x`                  | `--out=./C` + `\x`       |
 * | `--out=1:\x` / `--out=:\x`      | 同样在冒号处切           |
 * | `C:\dir\a.xml`（裸绝对路径）    | **原样**                 |
 * | `out=C:\dir\a.xml`（无前置破折）| **原样**                 |
 * | `/p=C:\x`                       | **原样**                 |
 * | `a=b:c`                         | **原样**                 |
 * | `--out=C\dir\a.xml`（无冒号）   | **原样**                 |
 *
 * 所以坏的是**一个**交集：以破折号开头、带 `=`、且 `=` 之后还有冒号 —— 切点在第一个冒号。
 * 「参数里有绝对路径」不是判据（裸路径那一行原样到达），按那个写就会拦掉本来能跑的命令。
 *
 * 判据与 {@link runPnpmSync} 里那段注释是同一条机制；导出是为了让用例能对**形状**本身
 * 下判，而不必真起一次宿主（一次宿主要 2–4s 且依赖这台机器上的 PowerShell 版本）。
 */
export const PS_UNSAFE_ARG_RE = /^-.*=[^:]*:/;

/**
 * 给定「调用方给的参数」与「这一跳是否走 PowerShell 宿主」，回那些会被切开的参数。
 *
 * 抽成纯函数是因为这条判据的**两个方向**都得能被执行：宿主形态下 `--x=C:\a.xml` 必须被
 * 挑出来，而同一批参数里的裸绝对路径与非宿主形态下的同一条必须**不被挑出来**（拦错了
 * 就是把一条本来能跑的命令拒掉，那比不拦更坏 —— 上表里后四行是这条边界的反面证据）。
 * 真起一次宿主来做这件事既慢又依赖机器，拿这一格判就够。
 *
 * @param {string[]} args 调用方给 pnpm 的参数（不含宿主自己的前缀）
 * @param {boolean} viaHost 这一跳是否经 `-File <shim>` 的宿主形态
 * @returns {string[]} 会被切开的参数（空 = 安全）
 */
export function hostUnsafeArgs(args, viaHost) {
  return viaHost ? args.filter((a) => PS_UNSAFE_ARG_RE.test(a)) : [];
}

/**
 * 同步跑一条 `pnpm …` 命令，形态由 `pnpmInvocation()` 一处判定。
 *
 * 存在的理由：`pnpmInvocation` 只解决了「**服务**怎么起」（`dev.mjs` / `start.mjs`
 * / `dev-launcher.mjs`），而**门禁与工具脚本**仍在自己拼可执行名 —— `check-format.cjs`
 * 写着 `process.platform === "win32" ? "pnpm.cmd" : "pnpm"`。那条判据在 Windows 上
 * 必错：批处理只有 cmd.exe 会解释，Node 起它直接 `EINVAL`（`res.error.code`），
 * 于是 `pnpm format:ratchet` / `check:all` 在提交门槛上直接崩 ——
 * `node scripts/gates/check-format.cjs` 只打印一句
 * `[format] 无法执行 prettier:spawnSync pnpm.cmd EINVAL` 就 exit 2
 * （ISSUE #638）。同一条坑在 §2.1.1 已解决过三次，这里是第四次，所以不再逐处修，
 * 而是把「同步跑一条 pnpm」也收成**唯一出口**。
 *
 * 契约（与既有 `pnpmInvocation` 一致）：
 *   · 调用方只给 pnpm 后面的参数，不拼可执行名、不按平台分叉；
 *   · 命令压根没起来（`spawnSync` 的 `error` / `status === null`）必须与「跑完但
 *     非零退出」分开报 —— 前者 stderr 通常是空的，只报退出码等于没说原因，
 *     而旧写法 `status ?? 0` 会把它读成**成功**（ISSUE #576 的形态）。
 *
 * `command` 是**已经解析好的形态**（`{command, prefixArgs}`）：给了就照它起，
 * 不再走 `pnpmInvocation()`。它存在是因为「PATH 上没有 pnpm、但盘上找到了它」
 * 这条路（平台的服务账号会话，ISSUE #2281）：那一侧的**发现**由
 * `ci-install-deps.mjs` 的 `ensurePnpmOnPath()` / `pnpmCli()` 做（它真起过 `-v`），
 * 而这里的形态判据按 `PATH × 扩展名` 找候选、看不到 `pnpm-native.exe` 这种名字 ——
 * 再把两者串起来只会得到「判据看得见、安装看不见」。**判据仍然只有一份**：
 * 这里不重新判定，只接受调用方给出的、已经被验证过的形态。
 *
 * @param {string[]} [args] 接在 pnpm 后面的参数
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number,
 *           stdio?: "pipe"|"inherit"|"ignore", name?: string, platform?: NodeJS.Platform,
 *           command?: { command: string, prefixArgs: string[] } | null }} [options]
 * @returns {{ ok: boolean, stdout: string, stderr: string, status: number | null,
 *             signal: NodeJS.Signals | null, error: NodeJS.ErrnoException | null,
 *             command: string, args: string[] }}
 *   `status === null && error` = 命令没起来（判据是 `error`，不是退出码）；
 *   `error` 不在而 `signal` 在 = 被信号打死（外击；真预算砍是 `error=ETIMEDOUT` + `SIGTERM`）。
 *   旧形状没有 `signal`，读数里打不出「被什么杀」，信号杀会被念成预算砍（ISSUE #3332）。
 */
export function runPnpmSync(
  args = [],
  {
    cwd,
    env = process.env,
    timeoutMs = 600_000,
    stdio = "pipe",
    name = "pnpm",
    platform = process.platform,
    command = null,
  } = {},
) {
  const invocation = command
    ? {
        command: command.command,
        args: [...command.prefixArgs, ...args],
        viaHost: command.prefixArgs.length > 0,
      }
    : pnpmInvocation(args, { env, platform, name });
  if (!invocation) {
    return {
      ok: false,
      stdout: "",
      stderr:
        `PATH 上找不到可用的 pnpm（未发现 ${name} 的任何可执行形态）。\n` +
        "  自查：pnpm check:toolchain（或 node scripts/gates/check-pnpm-available.mjs）",
      status: null,
      signal: null,
      error: Object.assign(new Error(`${name} not found on PATH`), {
        code: "ENOENT",
      }),
      command: name,
      args,
    };
  }
  /* ⚠️ **走 PowerShell 宿主时，`--x=…` 里不许有冒号**（`--outputFile.junit=C:\…` 那种）。
   * 实测机制（本机逐形状复现，边界表见 {@link PS_UNSAFE_ARG_RE}）：以破折号开头、带 `=`、
   * `=` 之后还有冒号的那一串，到达脚本时是**两个**参数（`--x=C` + `\dir\a.xml`）——
   * 切点在第一个冒号，所以驱动器前缀只是**最常见的那一种触发形状**。裸绝对路径与不带破折号
   * 的 `k=v:` 都原样到达，**不在拦的范围内**（拦了就是拒掉一条能跑的命令）。包引号没用
   * （`-File` 不剥引号，脚本收到的是带引号的字面量）。
   * 后果不是「报错看不懂」而是**语义被换掉**：CI 上那半截残参变成了 vitest 的位置过滤器，
   * 整跑以 `No test files found` 收场，看起来像「这个仓没有用例」（`cnb-2in-1k589j0kp`）。
   *
   * 所以这里**当场拒**（返回「命令没起来」那一族，与 `error` 同一条分流），而不是让
   * 一次坏翻译去冒充一次真失败。`viaHost === false`（直接可执行 / `cmd` 批处理形态）
   * 没有这个切分问题，一律不拦。修的方向：把值换成不含冒号的形式 —— 落点是文件时就是
   * **仓库内的相对路径**（`full-suite-run.mjs` 的 `toTransportSafePath()` 就是这么做的）。 */
  const unsafe = hostUnsafeArgs(args, invocation.viaHost);
  if (unsafe.length > 0) {
    const message =
      `参数里有 \`--x=…:…\` 这种形态，而这一跳走的是 PowerShell 宿主` +
      `（${invocation.command}）：\n${unsafe
        .map((a) => `      · ${a}`)
        .join(
          "\n",
        )}\n  PS 的 \`-File\` 会在第一个冒号处把一个参数切成两个（实测），于是被切剩的那半截会` +
      `变成程序的**位置参数** —— 表现是「什么都没匹配上」，不是「路径写错了」。\n` +
      `  出路：值里不要出现冒号（文件落点改成仓库内的相对路径，见 scripts/affected-tests/full-suite-run.mjs` +
      ` 的 toTransportSafePath）。`;
    return {
      ok: false,
      stdout: "",
      stderr: message,
      status: null,
      signal: null,
      error: Object.assign(new Error(message), { code: "EINVAL" }),
      command: invocation.command,
      args: invocation.args,
    };
  }
  // 回显的是**形态判据选出来的**那条（宿主 + `-File <shim>` 都带上）：源码里的
  // `pnpm <args>` 与这台机器上真正被执行的命令常常不是同一条（见 pnpmInvocation）。
  echoCommandLine(invocation.command, invocation.args);
  const startedAt = performance.now();
  const result =
    /** @type {{ status: number | null, stdout?: string, stderr?: string,
     *   signal?: NodeJS.Signals | null, error?: NodeJS.ErrnoException | null }} */ (
      spawnSync(invocation.command, invocation.args, {
        cwd,
        env,
        encoding: "utf8",
        timeout: timeoutMs,
        windowsHide: true,
        shell: false,
        stdio: stdio === "pipe" ? ["ignore", "pipe", "pipe"] : stdio,
      })
    );
  const error = result.error ?? null;
  noteSpawn(invocation.command, invocation.args, {
    ms: Math.round(performance.now() - startedAt),
    status: result.status ?? null,
    timedOut: error?.code === "ETIMEDOUT",
  });
  return {
    ok: !error && result.status === 0,
    stdout: String(result.stdout ?? ""),
    stderr: String(result.stderr ?? ""),
    // 「没起来」时 status 为 null：保留 null 而不是 `?? 0`，调用方必须显式分流。
    status: error ? null : (result.status ?? null),
    // 被信号打死时的信号名：旧形状丢掉它，读数就分不出「SIGTERM=预算砍」与
    // 「SIGKILL=外击（OOM / 杀树）」（ISSUE #3332 的现场正是后者被念成前者）。
    signal: result.signal ?? null,
    error,
    command: invocation.command,
    args: invocation.args,
  };
}
