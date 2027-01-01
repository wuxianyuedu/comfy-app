#!/usr/bin/env node
/* sequential-await: 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序 */
// `executor-host.mjs` — ComfyUI 执行器独立宿主（P3 §5 第 2 期·Phase 3-B0）
// ===========================================================================
//
// 两种启动形态，由 `COMFY_EXECUTOR` env 选择（与 launcher 的 2-C 门控同一判据）：
//
//   inline/未设 → **骨架形态（2-B 原样）**：boot + 心跳 + SIGTERM 干净收尾，
//     不碰 DB、不 import 任何 TS。2-B 的三条契约测钉的就是这个形态。
//   host → **运行时形态（3-B0 地基 / 3-B1 接流量）**：boot 跑注入链——
//     tsx 加载 TS → node:sqlite 文件库（与 `src/server/db.ts` 同一锚点规则）→
//     `createTaskRepoImpl(drizzle(proxy))` → **七条 seam 全注入**（deps 复用
//     Next 侧同一份实现，理由见 `bootRuntime` 文件头注释）→ Q2 首扫（只扫
//     host 片）→ 主循环每 `CLAIM_TICK_MS` 领一行（`claimNextQueued("host",1)`
//     → 由 `execPayload` 重建 Job → 与 Next 共用 `executor-dispatch.ts` 那一条 pull）
//     + 取消收尾（本地 kill 在飞 comfy-cli）。
//
// 为什么领取要配 reaper 归属分片：孤儿判决依赖**进程内**内存足迹
// （`isTaskClaimedInProcess`），host 看不见 inline 的在飞任务，不分片就会把
// inline 那些「QUEUED>30s 还没进 ComfyUI」的健康任务误判成孤儿杀掉。
// 分片判据与领取共用 impl 里同一条 `ownedBy()`。
//
// 用法（手动 / 单测）：
//   node scripts/executor-host.mjs                    骨架：boot → 心跳 5s → 常驻
//   COMFY_EXECUTOR=host node scripts/executor-host.mjs  运行时：注入链 + Q2 + 领取循环
//   加 --once         完成 boot（含注入链/Q2）后立即 exit 0（smoke 用）
//   加 --claim-once   额外跑**恰好一个**领取 tick 后 exit 0（契约测钩子；
//                     跳过就绪门控，验的是领取与载荷重建的机械步骤）
//   加 --interval=1000  心跳每 1s（默认 5s）
//
// 环境变量：
//   COMFY_EXECUTOR        inline|host；host 才跑注入链+领取（其它值按骨架，与 launcher 同判据）
//   COMFYAPP_HOST_LOG     心跳/boot 落盘文件；默认 `log/services/executor-host.log`
//   COMFYAPP_HOST_BOOT_ID 本次 boot 的短标识，进日志一行、便于跨进程 grep
//   DATABASE_URL          运行时形态的库地址（file: 前缀、相对 CWD=项目根，同 db.ts；
//                          未设时回读 .env——纯 Node 不注入 .env，见 resolveDatabaseUrl）
//   COMFYAPP_HOST_TRACE   执行链 trace 落点；默认 `log/comfyui/comfyui-trace-host.log`
//   COMFYAPP_HOST_CLAIM_TICK_MS 领取节拍；默认 2000
//
// 退出码：
//   0   正常 boot（+注入链/Q2/领取 tick，`--once` / `--claim-once`）或收到
//       SIGTERM/SIGINT 干净收尾
//   1   参数不合法 / 日志写盘失败但不影响主流程（只 warn）/
//       **运行时形态 boot 注入链失败**（缺 tsx、库不可达等——起不来的 host
//       必须大声死，不许退化成心跳假活，规范硬规则 4）
//
// 与 launcher 的关系：`spawnExecutorHost()`（2-C）只在 `COMFY_EXECUTOR=host`
// 时拉起本脚本，并把**归一化后**的 env 值显式传给子进程（`.env` 来源时子进程
// 本来看不到）；standalone 产物含 tsx 的打包验证属 3-D 灰度前置。

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { parseEnvFile } from "./devtools/env-preflight.mjs";
import { resolveExecutorMode } from "./launcher-core/executor-mode.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const argv = process.argv.slice(2);
const runOnce = argv.includes("--once");
const claimOnce = argv.includes("--claim-once");
const intervalArg = argv.find((a) => a.startsWith("--interval="));
const intervalMs = intervalArg ? Number.parseInt(intervalArg.split("=")[1] ?? "", 10) : 5000;

/** 日志路径：默认落 `log/current/services/executor-host.log`（追加不轮转，与
 *  `comfyui-runtime.log` 同族；current/ 的语义见规范 §4 —— 退出时整目录归档）。
 *  测试用 COMFYAPP_HOST_LOG 指到 tmpdir。 */
const logPath =
  process.env["COMFYAPP_HOST_LOG"] ??
  path.join(ROOT, "log", "current", "services", "executor-host.log");

/** 时间戳与 app-runtime.log 同形：本地时区、毫秒精度。避免在骨架阶段引入
 *  `src/lib/time-format` —— 那是 TS 侧、需要 tsx runtime 才能加载，Phase 2-C
 *  才会把 boot 顺序里的 configureXxx 链真接上；这里保持「纯 .mjs 无 TS」的
 *  最小依赖，方便单测直接 `spawn(node, [executor-host.mjs])`。 */
function localStamp(d = new Date()) {
  /** @param {number} n */
  const p2 = (n) => String(n).padStart(2, "0");
  /** @param {number} n */
  const p3 = (n) => String(n).padStart(3, "0");
  return (
    `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ` +
    `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${p3(d.getMilliseconds())}`
  );
}

/** 往本进程的日志通道写一行。
 * @param {string} msg @returns {void} */
function writeLine(msg) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    // runId 行前缀：本进程由编排器 spawn，runId 经 COMFYAPP_RUN_ID 透传。
    // 「grep runId 一把梭」要求**每个通道**都写这一列，靠各进程自己生成就散了。
    const runId = process.env["COMFYAPP_RUN_ID"];
    const tag = runId ? `[${runId}][executor-host] ` : "[executor-host] ";
    fs.appendFileSync(logPath, `[${localStamp()}] [INFO] ${tag}${msg}\n`, "utf8");
  } catch (error) {
    // 日志写不进不能拖崩主循环；stderr 一行 + 继续跑。
    process.stderr.write(
      `[executor-host] 写日志失败（忽略）：${error instanceof Error ? error.message : String(error)}\n`,
    );
  }
}

// 项目根的锚点：与 launcher-core/log.mjs 的写入方式对齐（相对 ROOT 定位、
// 不假设 CWD 与脚本目录一致）。这样未来 launcher 从其它工作目录拉起也不飘。
process.chdir(ROOT);

// 进程级兜底（ISSUE #4216）：与 Next 侧 instrumentation 同款——只记日志、不退出。
// 本宿主进程没有 Sentry 那层隐式副作用，一条后台循环的 rejection 不该打挂常驻宿主。
// 洪水防护（ISSUE #4256）：同一 message 只记首 3 条、之后每 50 条记一条——
// 周期循环里的每拍异常不再把日志文件灌满。
const safetyNetCounts = new Map();
/**
 * @param {string} kind
 * @param {unknown} reason
 * @returns {void}
 */
function reportSafetyNet(kind, reason) {
  const text = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
  const count = (safetyNetCounts.get(text) ?? 0) + 1;
  safetyNetCounts.set(text, count);
  if (count <= 3 || count % 50 === 0) {
    writeLine(`${kind}#${count}：${text}`);
  }
}
process.on("unhandledRejection", (reason) => {
  reportSafetyNet("unhandledRejection", reason);
});
process.on("uncaughtException", (error) => {
  reportSafetyNet("uncaughtException", error);
});

/** 心跳写失败只 warn 一条（不刷屏）——与日志写失败同待遇。 */
let heartbeatWarned = false;

const bootId = process.env["COMFYAPP_HOST_BOOT_ID"] ?? Date.now().toString(36);
/** FR-TM-07 节点标识：同机多宿主时用 COMFYAPP_HOST_NODE_ID 区分，缺省 hostname。 */
const nodeId = (process.env["COMFYAPP_HOST_NODE_ID"] ?? os.hostname()).trim() || "host";
const nodeName = (process.env["COMFYAPP_HOST_NODE_NAME"] ?? nodeId).trim() || nodeId;

/** 读 JSON 对象环境变量（节点能力 / 速率）；非法值时返回空对象并只 warn 一条。 */
let nodeEnvWarned = false;
/**
 * @param {string} key
 * @returns {Record<string, unknown>}
 */
function parseJsonObjectEnv(key) {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") {
    return {};
  }
  try {
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (error) {
    if (!nodeEnvWarned) {
      nodeEnvWarned = true;
      writeLine(
        `${key} 不是合法 JSON 对象（忽略，按默认节点能力）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
    return {};
  }
}

/** 心跳文件（ISSUE #4604）：Next 侧 reaper 判「host 片还有没有活宿主」的读数。
 *  与日志心跳同拍写一份小 JSON（`{t, bootId}`）；落在日志通道同目录（默认
 *  `log/current/services/`），路径可用 `COMFYAPP_HOST_HEARTBEAT` 覆盖。读侧在
 *  `src/lib/comfyui/host-heartbeat.ts`（默认落点与这里同形，用例钉住一致）。 */
const heartbeatPath =
  process.env["COMFYAPP_HOST_HEARTBEAT"] ??
  path.join(path.dirname(logPath), "executor-host-heartbeat.json");
/**
 * @param {number} now
 * @returns {void}
 */
function writeHeartbeat(now) {
  try {
    fs.mkdirSync(path.dirname(heartbeatPath), { recursive: true });
    fs.writeFileSync(heartbeatPath, JSON.stringify({ t: now, bootId, nodeId }));
  } catch (error) {
    // 与日志写失败同待遇：不拖垮主循环，但只 warn 一条（不刷屏）。
    if (!heartbeatWarned) {
      heartbeatWarned = true;
      writeLine(
        `heartbeat 文件写失败（忽略）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** 判据与 launcher **同源**于 `launcher-core/executor-mode.mjs`（ADR §14 D5）。
 *  这里原先自己写了一行 `(process.env.COMFY_EXECUTOR ?? "inline").toLowerCase()`：
 *  既没有 `trim()`、也没有 `.env` 回读，于是两种静默错配——
 *  ① `COMFY_EXECUTOR=" host "`：Next 侧归一化认它是 host、把行写成
 *     `claimedBy='host'`，本进程却按骨架起，于是任务永远停在队列里等回收器判失败；
 *  ② 只在 `.env` 里写开关（手工起 host 的常规给法）同样跑成骨架。
 *  只有显式 host 才走运行时注入链；其它值保持 2-B 骨架行为（Phase 2-B 的三条
 *  契约测不设此 env，不受影响）。 */
const { mode: executorMode, unknown: unknownExecutor } = resolveExecutorMode();
const runtimeMode = executorMode === "host";

/** `DATABASE_URL` 解析优先级对齐 Next 侧（`src/env.js` 先读进程 env、再回退
 *  `.env`）。launcher 拉起本进程时只透传 `process.env`、不会把 `.env` 里的值
 *  导进来，所以宿主必须自己回读 `.env`——否则自定义库路径下，Next 连 A 库、
 *  host 连默认的 `./db.sqlite`（B 库），领取与执行对不上同一份任务表。 */
function resolveDatabaseUrl() {
  if (process.env["DATABASE_URL"]) {
    return process.env["DATABASE_URL"];
  }
  try {
    const envPath = path.join(ROOT, ".env");
    if (fs.existsSync(envPath)) {
      const parsed = parseEnvFile(fs.readFileSync(envPath, "utf8"));
      const fromFile = parsed.get("DATABASE_URL");
      if (fromFile) {
        return fromFile;
      }
    }
  } catch {
    // 读 .env 失败不致命：退回默认库路径，与 db.ts 的空值兜底同形。
  }
  return "file:./db.sqlite";
}

/** 与 `src/server/db.ts::resolveDbPath` 同一锚点规则：`file:` 前缀剥离后按
 *  进程 CWD（已 chdir 到 ROOT）解析。不复用 db.ts 是因为它带 `import
 *  "server-only"`（宿主加载即 throw），这里只做等价的纯路径解析。
 * @param {string} url @returns {string} */
function resolveDbFile(url) {
  const value = url || "file:./db.sqlite";
  const raw = value.startsWith("file:") ? value.slice("file:".length) : value;
  return path.resolve(process.cwd(), raw || "./db.sqlite");
}

/**
 * `bootRuntime` 成功之后填的运行时句柄。
 *
 * 这个形状只按**本文件用到的那几件**写，类型取自这里的调用方式 —— 真正产生它们的
 * `src/lib/comfyui/host-runtime.ts` 是**动态 import** 进来的（构建期走预编译 bundle、
 * 开发期经 tsx），从这一侧拿不到它的导出类型；写成更细的声明就是编一份（与批 4 那张
 * 假 `@returns` 同一类缺陷，方向相反：那处是声明比实现少，这里写细就是比实现多）。
 * @typedef {Object} HostRuntime
 * @property {any} hostRepo
 * @property {any} cliProcs
 * @property {() => Promise<unknown>} interrupt
 * @property {(options?: any) => Promise<unknown>} claimAndDispatch
 * @property {(opts: { pid: number, detached: boolean, force: boolean }) => Promise<unknown>} killProcessTree
 * @property {(deps: any) => Promise<string | null>} reapInFlightCliProcs
 */

// 运行时句柄：bootRuntime 成功后填充，claim tick 与测试钩子共用。
/** @type {HostRuntime | null} */
let hostRuntime = null;

/** 节点注册 / 心跳 upsert：库表未就绪（首次建表前）只 warn 一条，不阻断宿主循环。 */
let nodeRegisterWarned = false;
async function registerRenderNode() {
  const runtime = hostRuntime;
  if (!runtime?.hostRepo?.recordRenderNodeHeartbeat) {
    return;
  }
  try {
    await runtime.hostRepo.recordRenderNodeHeartbeat({
      bootId,
      capabilities: parseJsonObjectEnv("COMFYAPP_HOST_CAPABILITIES"),
      name: nodeName,
      nodeId,
      rates: parseJsonObjectEnv("COMFYAPP_HOST_RATES"),
      seenAt: new Date(),
    });
  } catch (error) {
    if (!nodeRegisterWarned) {
      nodeRegisterWarned = true;
      writeLine(
        `render-node 心跳写库失败（忽略，待 schema 就绪后重试）：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** 领取节拍（ms）。与 inline 的「点一次跑一个」语义对齐：每 tick `take=1`，
 *  串行的深队列由 dispatch 的槽位判据（MAX_CONCURRENCY）管，这里不一次领一串。 */
const CLAIM_TICK_MS = Number.parseInt(process.env["COMFYAPP_HOST_CLAIM_TICK_MS"] ?? "", 10) || 2000;

/** 领一行并投递执行 + 取消收尾（P3 §5 ADR §14 D1 第二刀之后）：
 *  领取与提交的全部判据都在 `src/lib/comfyui/executor-dispatch.ts`（与 Next 侧
 *  同一条 pull：就绪门控 → 槽位 → `claimNextQueued` → 由 `execPayload` 重建 Job
 *  → comfy-cli），本进程只提供注入过的 `owner:"host"` 那份仓储与子进程句柄。
 *  这里原先自己写了「领 + 重建 + enqueue」三步，与 Next 侧那条内存队列并存成
 *  **两条**派发循环——判据分叉的根源（`RUNNING` 有两种含义、冷启动遗留行只有一
 *  侧会救、`queued` 统计恒 0）。留着这一层只因为收尾对账（kill + interrupt）
 *  是 host 独有的：它要碰本进程的 `cliProcs`。 */
async function claimTickOnce(options = {}) {
  /* 一次 tick 只读一次模块状态：先取进局部、再由那一句守卫 —— 模块级的
   * `hostRuntime` 会被 `bootRuntime` 赋值，跨 `await` 之后检查器不再相信上面那句
   * 守卫（这不是多余的判据，是「把一句守卫的作用域写实」）。 */
  const runtime = hostRuntime;
  if (!runtime) {
    return;
  }
  const claimedId = await runtime.claimAndDispatch(options);
  /* 这行是本进程「领到并交棒给执行链」的唯一可见证据（契约测与排障都读它）；
   * 领取判据本身在 dispatch 里，日志不重复写第二份。 */
  if (claimedId) {
    writeLine(`claim-dispatched taskId=${claimedId} bootId=${bootId}`);
  }
  await reconcileCancelled(runtime);
}

/** 取消收尾（ADR §13-3B1 决定 3 → §14 D2 落定形态）：用户点取消时 Next 只把行
 *  标成 CANCELLED（它看不见本进程的 `cliProcs`），tick 见到取消态就地 kill，
 *  并**由本侧**发 `interrupt()`——kill 只收走 comfy-cli，它提交的 prompt 还在
 *  ComfyUI 那边跑，不发就是「取消后继续出图」。
 *  kill 形态与 `enqueue.cancelTask` 同构（同一判据源，不另发明一套），被杀 cli
 *  的迟到回写由 impl 的终态守卫挡下（§14 D4）。
 * @param {HostRuntime} runtime 由调用点交出（`claimTickOnce` 已经过一次守卫） */
async function reconcileCancelled(runtime) {
  const { hostRepo, cliProcs } = runtime;
  /* 快照迭代是**刻意的**：循环体内会 `cliProcs.delete(taskId)`，直接迭代活的
   * Map 会在删除时跳键。unicorn/no-useless-spread 不看循环体的突变，属误报，
   * 禁用一行（台账：全仓此形态仅本处）。 */
  // oxlint-disable-next-line unicorn/no-useless-spread -- 展开是刻意克隆快照，避免引用共享（与上方同形）
  for (const taskId of [...cliProcs.keys()]) {
    try {
      const st = await hostRepo.findStatusAndPromptById(taskId);
      if (st?.status !== "CANCELLED") {
        continue;
      }
      const proc = cliProcs.get(taskId);
      if (!proc) {
        continue;
      }
      /* 硬规则 3：整树回收走 kill-process-tree，不单杀 leader。经 host-runtime
       * 的再导出取用——入口不逐个 import src/lib 的 TS 源（图只在 host-runtime
       * 一处声明，契约见 executor-host-artifact.test.ts）。 */
      try {
        await runtime.killProcessTree({ pid: proc.pid, detached: false, force: true });
      } catch {
        /* ignore：与 cancelTask 同形——进程可能已自己退了 */
      }
      cliProcs.delete(taskId);
      /* 中断由**握着子进程的这一侧**发（ADR §14 D2）：Next 看不见本进程的
       * cliProcs，所以它只负责把行标成 CANCELLED；真正让 ComfyUI 停手的是这里。
       * kill 只是收走 comfy-cli，它提交的 prompt 还在服务端跑着——不发 interrupt
       * 就会「取消后继续出图」。失败不致命：状态已经是 CANCELLED。 */
      let interruptState = "sent";
      try {
        await runtime.interrupt();
      } catch (error) {
        /* 同一个文件里另一处 catch（`claim-tick 异常` 那一句）用的就是这条判据，
         * 这一处漏了 —— `err` 是 `unknown`，`err?.message` 在类型上根本不存在
         * （TS2339），而不是「运行时会给出 message」。同形补齐，不改话术。 */
        interruptState = `failed:${error instanceof Error ? error.message : String(error)}`;
      }
      writeLine(`cancel-reaped taskId=${taskId} interrupt=${interruptState}`);
    } catch {
      /* DB 抖动不杀 tick：下一轮再看 */
    }
  }
}
/** 运行时图的两种加载形态（3-E1，ISSUE #1169）。判据是**内容**，不看 env、不猜意图：
 *   · dev 检出 —— `scripts/executor-host.runtime.mjs` 不在，装 tsx 的 ESM 钩子后加载
 *     `src/lib/**` 的源码态图（3-E 之前的运行路径，一字不差）。
 *   · standalone / 桌包产物 —— 那份预编译件在，直接 import 它。产物里既没有 `tsx`
 *     （devDependency）也不指望 `src/lib/**` 的 TS 源，所以这条分支必须存在。
 *     反向的缺件形态不会静默：产物少了预编译件就退回 dev 分支、以
 *     `Cannot find package 'tsx'` 大声 exit 1，而「产物里到底起不起得来」由
 *     `pnpm build` 收尾的冒烟拦下（scripts/devtools/smoke-executor-host-standalone.mjs）。
 *
 * 图本体在 `src/lib/comfyui/host-runtime.ts`——只管「宿主需要哪些模块」；进程外壳
 * 职责（env 解析 / 日志通道 / 心跳 / argv 钩子 / 领取节拍）全留在本文件，两种形态共用。 */
const RUNTIME_BUNDLE = path.join(ROOT, "scripts", "executor-host.runtime.mjs");

async function loadRuntimeGraph() {
  if (fs.existsSync(RUNTIME_BUNDLE)) {
    return await import(pathToFileURL(RUNTIME_BUNDLE).href);
  }
  const { register } = await import("tsx/esm/api");
  register();
  return await import("../src/lib/comfyui/host-runtime.ts");
}

/** 运行时注入链（3-B0 建地基 / 3-B1 接上执行链 / 3-E1 换成交付件）：把 P3 §5
 *  ADR §4 的 boot 顺序落到一个纯 Node 进程里。任何一步失败都**大声退出 1**——一个
 *  不注入却照常心跳的 host 比不起来的 host 更危险（规范硬规则 4：失败路径要有
 *  用户可见出口，不许静默退化）。
 *
 *  这些 seam 全部注入同一份 `hostRepo`（3-A/3-B1 的 impl 工厂）与**同一份 Next 侧
 *  实现**（client 的 resolveComfyBase/getView、core/logger）——它们都是 §18.4
 *  第三类模块，宿主可直接加载；设置经 `app-settings.server.ts` 的文件缓存读到与
 *  Next 相同的落盘值。实测「seam 全加载 + 注入」零 unhandled rejection。 */
async function bootRuntime() {
  const graph = await loadRuntimeGraph();
  const dbUrl = resolveDatabaseUrl();
  const hostRepo = await graph.createHostRepo(resolveDbFile(dbUrl));

  /* owner:"host" 与下面 configureReaper 的 owner 同源（ADR §14 D4 之后收口写入带
   * 归属条件）：不一致的表现是本进程的收口全部静默 skip 成 skipped-not-owned。 */
  graph.configureDispatch({ taskRepo: hostRepo, owner: "host" });
  // 同上：Q2 扫表与 30s 定时 sweep 都只收 host 片，绝不误杀 inline 的在飞任务。
  /* 宿主重启后立刻对账 RUNNING 行（年龄门槛 0）：本进程正常在飞的 prompt 有
   * promptToTask / cliProcs 守卫不会被碰，剩下的是上一个宿主退出留下的在飞任务——
   * 按 promptId 查 ComfyUI /history 与 /queue 接管（成功恢复产物、失败落终态）。 */
  graph.configureReaper({ taskRepo: hostRepo, owner: "host", runningStaleMs: 0 });
  graph.configureEnqueue({ taskRepo: hostRepo });
  graph.configureTraceLogPath(
    process.env["COMFYAPP_HOST_TRACE"] ??
      path.join(ROOT, "log", "current", "comfyui", "comfyui-trace-host.log"),
  );
  // 执行链四条 seam（3-B1）：deps 全部复用 Next 侧同一份实现（文件头理由）。
  graph.configureRunner({ taskRepo: hostRepo, log: graph.logger });
  graph.configureExecutorCli({
    logger: graph.logger,
    taskRepo: hostRepo,
    resolveComfyBase: graph.resolveComfyBase,
  });
  graph.configureExecutorFinalize({
    taskRepo: hostRepo,
    getView: graph.getView,
    runtimeLog: graph.logger,
  });
  graph.configureExecutorWs({ taskRepo: hostRepo });
  hostRuntime = {
    hostRepo,
    cliProcs: graph.cliProcs,
    interrupt: graph.interrupt,
    claimAndDispatch: graph.claimAndDispatchOnce,
    killProcessTree: graph.killProcessTree,
    reapInFlightCliProcs: graph.reapInFlightCliProcs,
  };
  await registerRenderNode();
  writeLine(
    "runtime inject-ok seams=runner+cli+finalize+ws+enqueue+reaper(owner=host)+dispatch(owner=host)+trace",
  );

  /* boot 诊断：本片（claimedBy='host'）现在有几行在排队。pull 模型下这个数字
   * 就等于「我起来之后会领走多少」——回收器不再把健康的排队行判死（ISSUE #1204），
   * 所以这行与真实可领行数从此一致，不再出现「数出 1、1.4s 后判失败」的自相矛盾。
   *
   * 表就绪守卫是给**桌包出厂第一跑**加的（3-E1）：编排器的 schema 同步排在拉起宿主
   * 之后，那一刻库里可能还没有 task 表，裸扫表抛错会把整条注入链判成「boot FAILED
   * 退出 1」——而「表还没建」不是故障。守卫与 reaper 用同一份 `isSchemaReady()`
   * （它内部也是先判就绪再 sweep）；跳过只少一行诊断，领取节拍照常往前走。 */
  const before = graph.isSchemaReady(dbUrl) ? await hostRepo.listQueuedIds("host", 20) : null;
  /* 起表即首扫就是 Q2 对账（ADR §14 D3：reaper 不再由模块加载自启，宿主显式
   * 起）。startReaper 内部的 sweepOnce 先过 `isSchemaReady()` 再跑两条 sweeper，
   * 之后按 30s 常驻——所以这里不再裸调 reapStale*Tasks：那会绕过表就绪守卫，
   * 而「表在、查询失败」这类真故障本来就该由 sweeper 自己的 catch 暴露。 */
  graph.startReaper();
  writeLine(
    `runtime q2-scan hostShardQueued=${before?.length ?? "schema-not-ready"} bootId=${bootId}`,
  );
}

writeLine(
  `boot pid=${process.pid} bootId=${bootId} node=${process.version} platform=${process.platform} mode=${runtimeMode ? "runtime" : "skeleton"}`,
);
/* boot 即写第一笔心跳：别让「宿主起来了、但领取循环还没跑到第一个 5s 节拍」的
 * 窗口里被 Next 侧的回收器当成「没有活宿主」（ISSUE #4604 的判活读数）。 */
writeHeartbeat(Date.now());
/* 认不出的值不猜意图：按骨架起，但必须留一行——否则用户写错一个字母换来的是
 * 「任务永远停在队列」而日志里一句解释都没有（规范硬规则 4）。 */
if (unknownExecutor) {
  writeLine(`COMFY_EXECUTOR="${unknownExecutor}" 不识别，按骨架起（可选：inline|host）`);
}

if (runtimeMode) {
  try {
    await bootRuntime();
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    writeLine(`runtime boot FAILED（注入链未通即退出，不退化成心跳假活）：${msg}`);
    process.stderr.write(`[executor-host] 运行时注入链失败，退出 1：${msg}\n`);
    process.exit(1);
  }
}

/* 测试/排障钩子：跑**恰好一个**领取 tick 就退出。exit 掐掉 enqueue 刚拉起的
 * 异步链（connect 的探测/自动拉起都还在 microtask 里），不会在测试机上真把
 * ComfyUI 带起来——契约测断的是「领取发生 + 行翻 RUNNING」，不是全链执行。 */
if (claimOnce) {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
  if (!hostRuntime) {
    writeLine("--claim-once 需要 COMFY_EXECUTOR=host（骨架形态没有可领取的运行时）");
    process.exit(1);
  }
  try {
    /* `--claim-once` 验的是「领取 + 载荷重建」这几步机械动作，就绪门控在没有真
     * ComfyUI 的机器上永远过不去，所以这里显式跳过它（常驻循环与 kick 都不跳）。 */
    await claimTickOnce({ skipReadyGate: true });
  } catch (error) {
    writeLine(`claim-tick FAILED：${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  process.exit(0);
}

if (runOnce) {
  writeLine(`--once 模式：boot${runtimeMode ? " + 运行时注入链" : ""} 完成、立即退出 0`);
  process.exit(0);
}

// 心跳：每 intervalMs 写一行（骨架与运行时形态共用，2-B 契约的存活证据），
// 并同拍刷新心跳文件（ISSUE #4604 的判活读数）。
const hb = setInterval(
  () => {
    writeLine(`heartbeat bootId=${bootId} node=${nodeId}`);
    writeHeartbeat(Date.now());
    if (hostRuntime) {
      void registerRenderNode();
    }
  },
  Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 5000,
);

/* 领取主循环（3-B1）：host 形态每 CLAIM_TICK_MS 领一行（无行可领时只是一个
 * 空 SELECT，不打日志防刷屏）；骨架形态不起这条循环。 */
/** 领取循环的定时器句柄；骨架形态不起这条循环，所以它一直是 null。
 * @type {ReturnType<typeof setInterval> | null} */
let claimHandle = null;
if (runtimeMode) {
  claimHandle = setInterval(() => {
    claimTickOnce().catch(
      /** @param {unknown} error */ (error) => {
        writeLine(
          `claim-tick 异常（下轮重试）：${error instanceof Error ? error.message : String(error)}`,
        );
      },
    );
  }, CLAIM_TICK_MS);
}

/** 收尾：停心跳与循环 → 回收在飞 comfy-cli（`cli-procs-shutdown.ts`，监督者重启不走入口）→ 退出。
 * @param {string} sig 触发它的信号名（两个注册点各给自己的那一个） */
function shutdown(sig) {
  clearInterval(hb);
  if (claimHandle !== null) {
    clearInterval(claimHandle);
  }
  writeLine(`shutdown sig=${sig}`);
  void (hostRuntime?.reapInFlightCliProcs(hostRuntime) ?? Promise.resolve(null))
    .then((/** @param {string | null} */ line) => line !== null && writeLine(line))
    .finally(() => process.exit(0));
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  shutdown("SIGINT");
});
