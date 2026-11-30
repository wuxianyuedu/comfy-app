/**
 * `executor-cli.ts` — comfy-cli 执行路径（**两种格式统一**）
 * ===========================================================================
 *
 * comfy-cli 提交路径。本模块提供：
 *   - {@link cliProcs}          正在运行的 comfy-cli 子进程表（供取消）
 *   - {@link executeViaComfyCli} 工作流提交 + stdout 事件收割
 *   - {@link applyRawOverrides}  把 canvas 的 workflowInputs 注入 raw json
 *
 * **两种格式都经 comfy-cli**（`comfy run --workflow` 两种都吃：API 格式是它的
 * 默认输入，UI-format 由它自动做权威的 UI→API 转换并展开子图）：
 *   - RAW 原件：注入画布覆盖 → 剔除无后端实现的纯 UI 控制节点 → 交 cli；
 *   - API 图  ：剔除 bypass / 静音 / 纯前端节点并穿透连线（见 execution-graph）
 *               → 交 cli **直接提交**。
 * 统一的好处是提交、校验错误、日志口径只有一套（此前 API 走 postPrompt，
 * 同一份工作流换个格式就有不同的报错文案）。
 *
 * 成功/失败统一走 executor-finalize 的收口。
 *
 * @module comfyui/executor-cli — comfy-cli 执行路径（**两种格式统一**）
 */
// §18.4 三选一：本模块走第三类（纯 Node 宿主），依赖登记在
// `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
// 三条 server-only 侧静态值 import（logger / taskRepository / resolveComfyBase）
// 全改成 lazy：logger 走**加载即 fire-and-forget + module-level ref + 静默
// skip**（诊断通道），taskRepository / resolveComfyBase 在 `executeViaComfyCli`
// 顶部一次性 resolve、下游 closure 沿用原名（关键路径，拿不到 → reject）。
// Node 内建 child_process / fs / path 值 import 保留（本模块 spawn comfy-cli
// 子进程 + 读写临时工作流文件）。
// ⚠️ 传递闭包：`./client` 与 `../core/repository` 各自仍静态引 server-only 侧
// （logger → app-runtime-log → server-only throw、repository 直接 server-only），
// 登记进 PURE_NODE_HOSTS 是「标方向 + 消化 unguarded」，不是「本模块已能在纯
// Node 里加载」——那要等 client / repository / app-runtime-log 各自拆完。
import { errorText } from "~/lib/error-message";
import { COMFY_JOB_TIMEOUT_MS } from "../retry-policy";
import { sqliteAwareErrorText } from "~/lib/sqlite-error";
import { getSettingsSync } from "../app-settings/app-settings.server";
import { fireAndForget } from "~/lib/async-action";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import { tailWindow } from "~/lib/page-window";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { primaryModelName } from "./executed-model";
import { comfyCliInterpreter, comfyCliMissingHint } from "./comfy-cli-python";
import {
  augmentReferenceImageLoadersApi,
  augmentReferenceImageLoadersRaw,
} from "./reference-loader-augment";
import {
  applyReferenceLoaderChainsApi,
  applyReferenceLoaderChainsRaw,
} from "./reference-loader-chain";
import { buildReferenceChainCatalog } from "./reference-loader-catalog";
import { fetchObjectInfo } from "./raw";
import { state, log, appendRawCli, isCancellingHere } from "./runner-state";
import type { Job } from "./runner-state";
import { complete, fail } from "./executor-finalize";
import {
  createCliEnvelopeParser,
  createCliFinisher,
  createCliStderrSink,
} from "./executor-cli-stream";
import { prepareGraphForExecution } from "./execution-graph";
import { stripUiOnlyNodes } from "./raw-ui-only-nodes";
import { applyApiOverrides, applyRawOverrides, type JsonRecord } from "./raw-overrides";
import { trace } from "./trace";
import { COMFYUI_DEFAULT_PORT, LOOPBACK_HOST } from "../endpoints";

/* 进度落库失败已留痕的任务（ISSUE #4268）：进度事件高频，每个任务只记第一次
 * 失败防刷屏；集合带上限（超限清空重来），不随任务数无界增长。 */
const progressPersistWarned = new Set<string>();

/* ── 依赖注入接缝（P3 §5 第 1 期·第三步·执行批） ────────────────────── */

export type LoggerLike = { warn(msg: string): void };
export async function loadRealTaskRepo() {
  return (await import("../core/repository")).taskRepository;
}
async function loadRealResolveComfyBase() {
  return (await import("./client")).resolveComfyBase;
}
export type TaskRepoForCli = Pick<
  Awaited<ReturnType<typeof loadRealTaskRepo>>,
  "markRunning" | "updateProgress"
>;
export type ResolveComfyBaseFn = () => Promise<string>;

/** 本模块用到的三条 server-only 侧依赖的最小形状。host（Next 侧无需、executor
 *  host 必用）通过 `configureExecutorCli` 覆盖任一条；未覆盖的走 lazy 兜底。 */
export type ExecutorCliDeps = {
  logger: LoggerLike;
  resolveComfyBase: ResolveComfyBaseFn;
  taskRepo: TaskRepoForCli;
};

let depsOverride: Partial<ExecutorCliDeps> = {};

export function configureExecutorCli(next: Partial<ExecutorCliDeps>): void {
  depsOverride = { ...depsOverride, ...next };
}

/** logger 是**诊断通道**：加载即 fire-and-forget 拉 Next 侧真单例；拿不到
 *  （纯 Node 未 configure、或 logger 内部 dynamic import 撞 server-only throw）
 *  时 `cliWarn` 静默 skip，与 runner-state / trace 的契约同构。 */
let _loggerRef: LoggerLike | null = null;
void import("~/lib/core/logger")
  .then((m) => {
    _loggerRef ??= m.logger;
  })
  .catch(() => {
    /* 静默：诊断通道不得把生成带崩 */
  });

function cliWarn(msg: string): void {
  (depsOverride.logger ?? _loggerRef)?.warn(msg);
}

/** 看门狗共用的整树回收（硬规则 3，#4603）：comfy-cli 若带出子进程，单杀
 * leader 会留孤儿。收口走 fireAndForget（定时器回调是同步上下文）。 */
function killCliTree(taskId: string, child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  fireAndForget(killProcessTree({ pid, detached: false, force: true }), (e) => {
    cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `回收 comfy-cli 进程树失败（task=${taskId}）`)}`);
  });
}

/* 临时工作流目录的形状只有这一份出处：写入（executeViaComfyCli）与
 * 清理（settle 时的删除 + reaper 的兜底扫描）都引用它，别处不重拼。 */
const TEMP_WORKFLOW_DIR = path.join(process.cwd(), "temp", "comfy-cli");
/** 崩溃孤儿的保留窗：进程在「写完」与「收口」之间崩掉时文件会留下，
 * 按 mtime 留一小时余量再删（收口即删是正常路径，这里只兜孤儿）。
 *
 * 必须导出：它是公开签名 `pruneTempWorkflowFiles.maxAgeMs` 的缺省值，注释里的
 * `{@linkcode}` 也指它——typedoc 只收「从入口可达且带 export」的符号，不导出
 * 会让 API 文档自检报「resolved but is not included」（ISSUE #4407 / 先例 #2835）。 */
export const TEMP_WORKFLOW_MAX_AGE_MS = 60 * 60_000;

/**
 * 清理崩溃残留的临时工作流文件（#4225）：正常路径在任务收口（settle）时就删，
 * 这里只兜「写完与收口之间进程崩掉」的孤儿——按 mtime 留 {@linkcode TEMP_WORKFLOW_MAX_AGE_MS}
 * 的余量，目录不存在 / 读不到就整轮跳过（诊断通道，不参与业务退码）。
 * reaper 的 `sweepOnce` 每拍顺带跑一次。
 */
export async function pruneTempWorkflowFiles(
  maxAgeMs: number = TEMP_WORKFLOW_MAX_AGE_MS,
  dir: string = TEMP_WORKFLOW_DIR,
): Promise<void> {
  let entries: Array<string>;
  try {
    entries = await fs.readdir(dir);
  } catch {
    /* 目录不存在 = 没有残留 */
    return;
  }
  const cutoff = Date.now() - maxAgeMs;
  await Promise.all(
    entries
      .filter((name) => name.startsWith("wf-") && name.endsWith(".json"))
      .map(async (name) => {
        try {
          const stat = await fs.stat(path.join(dir, name));
          if (stat.mtimeMs < cutoff) {
            await fs.unlink(path.join(dir, name));
          }
        } catch {
          /* 单个文件失败（被并发收口删掉 / 句柄占用）不影响其余 */
        }
      }),
  );
}

/** taskRepo / resolveComfyBase 是关键路径：拿不到（未注入 + 纯 Node dynamic
 *  import 撞 server-only）→ 让 `executeViaComfyCli` 的 await 直接 reject，
 *  caller（executor-dispatch）感知。 */
async function resolveTaskRepo(): Promise<TaskRepoForCli> {
  if (depsOverride.taskRepo) {
    return depsOverride.taskRepo;
  }
  return loadRealTaskRepo();
}

async function resolveBaseFn(): Promise<ResolveComfyBaseFn> {
  if (depsOverride.resolveComfyBase) {
    return depsOverride.resolveComfyBase;
  }
  return loadRealResolveComfyBase();
}

// 保持 executor.ts barrel 的 `applyRawOverrides` 导出不变
//（纯逻辑已抽到 ./raw-overrides，这里仅透传）。
export { applyRawOverrides };

/* HMR 安全：comfy-cli 子进程表必须挂在 globalThis 上。
 *
 * 它是 QUEUED reaper 判定「任务是否仍被本进程认领」的三个信号之一
 * （见 reaper.ts 的 isTaskClaimedInProcess）。模块级 `new Map()` 在
 * Next.js/Turbopack 重新求值该模块时会得到一个**空 Map**，而另一个
 * 模块实例里正在跑的 comfy-cli 子进程句柄仍留在旧 Map 上——reaper 于是
 * 看不到在飞任务，把健康任务误判为孤儿并标 FAILED（原始路径的 DB 行在
 * comfy-cli 回传 prompt_id 前一直是 QUEUED/promptId=null）。
 * 同族单例（runner-state / reaper 定时器 / lifecycle 启动锁）都已挂在
 * globalThis 上，这里补齐最后一个漏网项。 */

declare global {
  var __comfyCliProcs_v1: Map<string, ChildProcess> | undefined;
}

export const cliProcs: Map<string, ChildProcess> = (globalThis.__comfyCliProcs_v1 ??= new Map<
  string,
  ChildProcess
>());

/** 看门狗比单任务执行超时更宽一档（多出的 15 分钟留给 ComfyUI 收尾 / 队列排队）。
 *  按工作流独立超时（ISSUE #5378）时以任务值为准，缺省仍是全局档。 */
function cliWatchdogMs(timeoutMs: number | undefined): number {
  return (timeoutMs ?? COMFY_JOB_TIMEOUT_MS) + 15 * 60 * 1000;
}

/** 清洗来自任务 `params` 列的 `outputNodeIds`（部分执行目标，comfy-cli
 *  v1.24.0 `--output-node-ids`）。库里那一列是历史数据，形状不作保证：
 *  只收「非空字符串数组」，去重、去掉空串，条数封顶（防失控载荷）；
 *  不是数组或清完为空 → undefined（= 整图执行，与旧行为逐字一致）。 */
export function sanitizeOutputNodeIds(raw: unknown): Array<string> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const ids: Array<string> = [];
  for (const item of raw) {
    if (typeof item !== "string") {
      continue;
    }
    const trimmed = item.trim();
    if (trimmed && !ids.includes(trimmed)) {
      ids.push(trimmed);
    }
    if (ids.length >= 64) {
      break;
    }
  }
  return ids.length > 0 ? ids : undefined;
}

/** `python -m comfy_cli run …` 的完整参数清单（**纯函数**：单测直接断言，
 *  不必起真进程）。
 *
 *  `outputNodeIds` 非空时逐个追加**可重复**的 `--output-node-ids <id>`
 *  （comfy-cli 只执行这些输出节点及其依赖子图；本地与云端都支持）。
 *
 *  **不带 `--client-id`**（ISSUE #4599）：comfy-cli 1.26.0 起把它按「借用的
 *  client id」处理——本次运行的事件会定向给那个 client，而 `--wait` 下 cli
 *  自己的 watcher socket 收不到事件，会静默挂到超时，因此它**提前拒绝**这个
 *  组合（`client_id_rejected`，reason=wait）。`--wait` 是本应用进度/收口
 *  流水线的承重参数（stdout NDJSON → executor-cli-stream → DB → SSE），不能
 *  去掉，所以这里不下发 client id；ComfyUI 侧对账用 cli 在 `queued` 事件里
 *  回报的它自生成的 `client_id`（executor-cli-stream 的提交日志行会带出）。 */
export function buildComfyCliRunArgs(options: {
  host: string;
  outputNodeIds?: ReadonlyArray<string>;
  port: number;
  timeoutMs?: number;
  workflowFile: string;
}): Array<string> {
  const args = [
    "-m",
    "comfy_cli",
    "run",
    "--workflow",
    options.workflowFile,
    "--json",
    "--wait",
    "--where",
    "local",
    "--host",
    options.host,
    "--port",
    String(options.port),
    "--no-notify",
    "--timeout",
    String(Math.round((options.timeoutMs ?? COMFY_JOB_TIMEOUT_MS) / 1000)),
  ];
  for (const id of options.outputNodeIds ?? []) {
    args.push("--output-node-ids", id);
  }
  return args;
}

/* 纯 UI 节点的名单与剔除逻辑收在 `./raw-ui-only-nodes`（纯叶子：单测可直接喂
 * 夹具，不必把本模块那一串服务端依赖拉进测试；名单缺项此前也没有判据会红 —— 那
 * 正是 `Bookmark (rgthree)` 让整单校验失败的成因）。 */

/** 装载链目录（#4376）：计划非空时现查 object_info 归一；ComfyUI 未就绪 → null
 *  （计划本轮不生效，相关入口回落裸 LoadImage），打一行 warn 说明。 */
async function resolveChainCatalog(
  taskId: string,
  loaderPlan: Job["loaderPlan"],
): Promise<ReturnType<typeof buildReferenceChainCatalog>> {
  if (!loaderPlan || Object.keys(loaderPlan).length === 0) {
    return null;
  }
  const catalog = buildReferenceChainCatalog(await fetchObjectInfo());
  if (catalog === null) {
    log(taskId, "warn", "参考图装载计划未生效：ComfyUI 节点目录不可用，相关入口回落裸 LoadImage");
  }
  return catalog;
}

/** 工作流就绪段（从 {@link executeViaComfyCli} 按职责拆出，规范 §12.13）：
 *  RAW / API 两条分支的图收拾 + 临时工作流文件落盘 + 主模型名入日志。
 *  返回 null 表示空图（没有可执行节点）——失败已在本函数内收口，调用方直接返回。 */
async function prepareCliWorkflow(
  job: Job,
  taskId: string,
  isRaw: boolean,
): Promise<{ patched: JsonRecord; tmpFile: string } | null> {
  const { rawJson, prompt, overrides } = job;
  let patched: JsonRecord;
  /* 装载链目录（#4376）：计划命中的端点按预设实例化子图时要用节点类定义。 */
  const chainCatalog = await resolveChainCatalog(taskId, job.loaderPlan);
  if (isRaw) {
    /* 装载链（#4376）：计划命中的端点按预设实例化 LoadImage → 处理链子图，
     * 再把剩余覆盖项交给裸增强。 */
    const chained = applyReferenceLoaderChainsRaw(rawJson, overrides, job.loaderPlan, chainCatalog);
    if (chained.added > 0) {
      log(taskId, "info", `参考图装载链：${chained.added} 个入口按预设生成装载子图`);
    }
    /* 图增强（#4355）：参考图落点是张量图片入口（无 widget）时，先自动补
     * LoadImage 装载节点再应用覆盖 —— 否则多参考图工作流第 2~N 张图没有可写之处
     * （只能在每个工作流的画布里手工加节点）。 */
    const augmented = augmentReferenceImageLoadersRaw(chained.graph, chained.overrides);
    if (augmented.added > 0) {
      log(taskId, "info", `图增强：为 ${augmented.added} 个张量图片入口自动补 LoadImage 装载节点`);
    }
    patched = applyRawOverrides(augmented.graph, augmented.overrides);
    const stripped = stripUiOnlyNodes(patched);
    patched = stripped.raw;
    if (stripped.removed > 0) {
      log(
        taskId,
        "info",
        `已剔除 ${stripped.removed} 个纯 UI 控制节点（无后端实现），避免 comfy-cli 校验失败`,
      );
    }
  } else {
    /* API 图：comfy-cli 对 API 格式是原样提交，**既不会应用画布覆盖，也不会做
     * 前端语义**（剔除 bypass / 静音节点、穿透断掉的连线）——两者都在这里做。
     *
     * 顺序不能反：先注入覆盖、再收拾图。被旁路/静音的节点会被收拾掉，写给它们的
     * 覆盖项本就该随之丢弃（它们不会执行）。 */
    /* 装载链（#4376）：同 RAW 侧，先按计划实例化装载子图，剩余端点再走裸增强。 */
    const chained = applyReferenceLoaderChainsApi(prompt, overrides, job.loaderPlan, chainCatalog);
    if (chained.added > 0) {
      log(taskId, "info", `参考图装载链：${chained.added} 个入口按预设生成装载子图`);
    }
    const augmented = augmentReferenceImageLoadersApi(chained.graph, chained.overrides);
    if (augmented.added > 0) {
      log(taskId, "info", `图增强：为 ${augmented.added} 个张量图片入口自动补 LoadImage 装载节点`);
    }
    const withOverrides = applyApiOverrides(augmented.graph, augmented.overrides);
    const prep = prepareGraphForExecution(withOverrides);
    if (!Object.keys(prep.graph).length) {
      log(taskId, "error", "工作流没有可执行的节点（可能全部被禁用）");
      fireAndForget(fail(taskId, "", "工作流没有可执行的节点（可能全部被禁用）"), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 空图收口异常`)}`);
      });
      return null;
    }
    if (prep.removed.length) {
      log(
        taskId,
        "info",
        `执行前跳过 ${prep.removed.length} 个禁用/纯前端节点${
          prep.droppedInputs ? `，丢弃 ${prep.droppedInputs} 个悬空输入` : ""
        }`,
      );
    }
    patched = prep.graph;
  }
  /* 临时工作流文件统一放到项目根目录 temp/comfy-cli/，便于清理和跨平台管理。 */
  await fs.mkdir(TEMP_WORKFLOW_DIR, { recursive: true });
  const tmpFile = path.join(TEMP_WORKFLOW_DIR, `wf-${taskId}.json`);
  log(taskId, "info", `写入临时工作流文件：${tmpFile}`);
  await fs.writeFile(tmpFile, JSON.stringify(patched), "utf8");
  // 记下本次实际提交出去的工作流：RAW 是（覆盖 + 剔除后的）未展开原件，
  // API 是（剔除/穿透后的）图。任务完成落盘为 workflow.json 供完整复现。
  state().executedWorkflow.set(taskId, patched);
  log(
    taskId,
    "info",
    `工作流文件就绪（${Object.keys(patched.nodes ?? {}).length || Object.keys(patched).length} 节点）`,
  );
  /* 主模型名入日志（复用 `executed-model.ts` 的双格式识别，与状态栏同一份
   * 口径）：模型名是执行日志里最常被追问的上下文，出问题时「当时用的哪个
   * 模型」必须能直接从面板读到，不必去翻 trace 或工作流文件。识别不出
   * （图里没有主模型加载节点）就不打这一行，别用占位文案添噪。 */
  const modelName = primaryModelName(patched);
  if (modelName !== null) {
    log(taskId, "info", `使用模型：${modelName}`);
  }
  return { patched, tmpFile };
}

export async function executeViaComfyCli(job: Job) {
  // 关键路径依赖在函数入口 resolve 成同名局部（`taskRepository` /
  // `resolveComfyBase`）；下游 closure 沿用旧名，call site 一字不动。
  // 拿不到（未注入 + 纯 Node dynamic import 撞 server-only）→ 本函数直接
  // reject，让 scheduler / enqueue 感知，符合 P3 迁移的启动契约。
  const taskRepository = await resolveTaskRepo();
  const resolveComfyBase = await resolveBaseFn();
  const s = state();
  const { taskId, rawJson } = job;
  /* RAW 原件走 UI→API 转换；没有 rawJson 就是 API 图，直接提交。 */
  const isRaw = rawJson !== null && rawJson !== undefined;
  /* RAW 路径的入口行：让用户在日志面板上直接看出「任务正由哪条路径处理」。
   * 加这行之前，提交后要等第一条 stdout JSON 事件（常在 5–30s 之后，
   * Python venv 启动完）才会安静结束 —— 面板上看不出是在跑还是卡住。 */
  log(
    taskId,
    "info",
    isRaw
      ? `→ executeViaComfyCli 入口（RAW UI-format，由 comfy-cli 做 UI→API 转换）`
      : `→ executeViaComfyCli 入口（API 图，由 comfy-cli 直接提交）`,
  );
  /* 工作流名入日志：执行日志要能自包含地回答「这次跑的是哪个工作流」——
   * 面板标题是客户端从运行登记表拼的，落库的日志行才是可回放/可导出的
   * 现场。入队方（generate 路由 / 工坊运行编排）都带得上；旧任务缺省时
   * 如实显示「未知」。 */
  log(taskId, "info", `工作流：${job.workflowName ?? "（未知）"}`);
  const base = await resolveComfyBase();
  let host = LOOPBACK_HOST;
  let port = COMFYUI_DEFAULT_PORT;
  try {
    const u = new URL(base);
    host = u.hostname === "localhost" ? LOOPBACK_HOST : u.hostname;
    port = Number.parseInt(u.port) || COMFYUI_DEFAULT_PORT;
  } catch {
    /* keep defaults */
  }
  log(taskId, "info", `ComfyUI 目标：${host}:${port}（${base}）`);

  const prepared = await prepareCliWorkflow(job, taskId, isRaw);
  if (prepared === null) {
    return;
  }
  const { patched, tmpFile } = prepared;

  const py = comfyCliInterpreter(getSettingsSync().comfyCliPython);
  const outputNodeIds = sanitizeOutputNodeIds(job.outputNodeIds);
  const args = buildComfyCliRunArgs({
    host,
    outputNodeIds,
    port,
    timeoutMs: job.timeoutMs,
    workflowFile: tmpFile,
  });
  if (outputNodeIds !== undefined) {
    /* 部分执行（comfy-cli v1.24.0）：只跑这些输出节点及其依赖子图 —— 调试时把
     * 大工作流拆成「只跑可疑输出分支」，快速二分故障在上游还是某条输出链路。 */
    log(
      taskId,
      "info",
      `部分执行：只跑输出节点 ${outputNodeIds.join("、")} 及其依赖子图（--output-node-ids）`,
    );
  }

  // 提前检查 Python 解释器是否存在，避免把原始 ENOENT 抛给用户
  try {
    await fs.access(py, fs.constants.F_OK);
  } catch {
    /* 判据用**文件**而不是环境变量（§1.5 / §7.6 的取向：环境开关会撒谎，文件内容
     * 不会）——`pnpm-lock.yaml` 是产物护栏明令不许随包的形状
     * （`check-standalone-contents.cjs` 的「门禁锁文件」），所以它只在真检出里在。
     * **不能**拿 `scripts/dev-launcher.mjs` 当判据：那份是运行期脚本，随桌包载荷一起出去。 */
    const inCheckout = await fs
      .access(path.join(process.cwd(), "pnpm-lock.yaml"), fs.constants.F_OK)
      .then(() => true)
      .catch(() => false);
    const hint = comfyCliMissingHint({ inCheckout });
    log(taskId, "error", `未找到 comfy-cli Python 解释器：${py}\n${hint}`);
    fireAndForget(fail(taskId, "", `未找到 comfy-cli Python 解释器：${py}`), (e) => {
      cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 缺解释器收口异常`)}`);
    });
    return;
  }

  /* 把真实的 comfy-cli 命令打进日志：用户（以及支持现场）能直接从日志面板
   * 复现这次调用，不必去翻 devtools。 */
  log(
    taskId,
    "info",
    `comfy-cli 执行${isRaw ? " raw 工作流（UI→API 转换）" : " API 工作流"}（${host}:${port}）`,
  );
  /* 客户端标识不再随提交下发（ISSUE #4599，见 buildComfyCliRunArgs 的注释）；
   * ComfyUI 侧对账用的 client_id 由 comfy-cli 在 `queued` 事件里回报，
   * executor-cli-stream 的提交成功日志行会把它带出来。 */
  // 打完整解释器路径而不是裸 `python.exe`：这一行的用途是「照着复现这次调用」，
  // 而解释器落在哪（设置项 / 项目根 venv）正是复现时最容易搞错的一件事。
  log(taskId, "info", `  ${py} ${args.join(" ")}`);
  /* ISSUE #216：把完整命令行写进 trace，便于在支持现场原样复现。 */
  trace("cli", taskId, "启动 comfy-cli", {
    bin: py,
    args,
    host,
    port,
    workflowFile: tmpFile,
  });
  /* 起进程前显式打一行：让用户在（可能很慢的）Python 启动之前先看到
   * "→ 启动" 标记。没有这行时，raw 提交后的首条日志是
   * "comfy-cli 执行 raw 工作流" 加一段长静默，看起来和卡死没有区别。 */
  log(
    taskId,
    "info",
    isRaw
      ? `→ 启动 comfy-cli 进程（raw UI-format → API 转换）`
      : `→ 启动 comfy-cli 进程（API 图直接提交）`,
  );

  let promptId: string | null = null;
  let settled = false;

  const child = spawn(/*turbopackIgnore: true*/ py, args, {
    cwd: process.cwd(),
    /* `PYTHONUNBUFFERED=1`：非 TTY 的管道上 python 的 stdout 是**块缓冲**，事件会
     * 成批迟到。实测后果不是「不好看」而是两条真缺陷——`prompt_id` 与 progress
     * 要到收尾才落库，于是进度条整轮停在 0%，而这行 `RUNNING` 且 `promptId` 为空
     * 的记录一度落在两条 sweeper 的判据之外（ISSUE #1184）。打开行缓冲让事件实时
     * 到，回收侧的「两轮观察」才有可信的时间窗。
     *
     * 两个编码项（ISSUE #1164）是给 **Python 自己**的，不是给我们这侧的 stream 解码：
     * 中文 Windows 的 ANSI 代码页是 GBK/CP936，Python 在非 ASCII locale 下默认
     * `sys.stdout` 与 `open()` 都跟着 locale 走。实测两种坏法：
     *   · stdout 按 GBK 编码 → 我们 `child.stdout.setEncoding("utf-8")` 解出乱码，
     *     `[comfy-cli 原始]` 行与 prompt 中文进日志就是坏的；
     *   · 更狠的一条：**`PYTHONIOENCODING=utf-8` 修不了它** —— `open()` 仍按 GBK 读，
     *     读我们写出的 UTF-8 工作流文件（含中文 prompt）直接 `UnicodeDecodeError`、
     *     exit=1 任务失败。只有 `PYTHONUTF8=1`（UTF-8 模式）能让 stdio 与 `open()`
     *     两边都锁 UTF-8。
     * 两个都给：`PYTHONUTF8` 管全局（含文件读），`PYTHONIOENCODING` 再显式钉死 stdio，
     * 与 `lifecycle-launch.ts` 给 ComfyUI 本体那一份同形（那里为 emoji 崩溃立的口径）。
     * 判据见 `tests/comfy-cli-python-utf8.test.ts`。 */
    env: {
      ...process.env,
      DO_NOT_TRACK: "1",
      COMFY_CLI_NO_TELEMETRY: "1",
      PYTHONUNBUFFERED: "1",
      PYTHONUTF8: "1",
      PYTHONIOENCODING: "utf8",
    },
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  cliProcs.set(taskId, child);
  log(taskId, "info", `comfy-cli 进程已启动（pid=${child.pid ?? "?"}，等待 stdout…）`);
  trace("cli", taskId, `进程已启动 pid=${child.pid ?? "?"}`);

  const guard = setTimeout(() => {
    if (settled) {
      return;
    }
    /* 取消路径已经接管这个任务（ISSUE #4800）：杀进程与终态都归取消收口，
     * 看门狗不再把同一轮判成「执行超时」抢写 FAILED。这里不落 settled，
     * 让随之而来的 close 事件走「已随取消退出」的收口。 */
    if (isCancellingHere(taskId)) {
      return;
    }
    settled = true;
    killCliTree(taskId, child);
    cliProcs.delete(taskId);
    fireAndForget(fail(taskId, promptId ?? "", "comfy-cli 执行超时（看门狗）"), (e) => {
      cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 看门狗收口异常`)}`);
    });
  }, cliWatchdogMs(job.timeoutMs));

  /* stdout / stderr 的流解析与 envelope 收口都收在 executor-cli-stream.ts：
   * 这些回调此前是内联闭包（合计约 240 行），捕获 promptId / patched /
   * settled，只能起真进程验证（ISSUE #570 第 5 项）。 */
  const finish = createCliFinisher({
    taskId,
    log,
    patched,
    complete: (id, pid) => {
      fireAndForget(complete(id, pid), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `complete(${id}) 收口异常`)}`);
      });
    },
    fail: (id, pid, detail, ves) => {
      fireAndForget(fail(id, pid, detail, ves), (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${id}) 收口异常`)}`);
      });
    },
    settle: () => {
      if (settled) {
        return false;
      }
      settled = true;
      clearTimeout(guard);
      cliProcs.delete(taskId);
      /* 临时工作流文件的生命周期到收口为止（#4225）：comfy-cli 启动时读入，
       * 之后不再需要——所有收口路径（complete/fail/看门狗/进程退出）都汇聚到
       * 这一个 settle。best-effort：Windows 上句柄未放时会 EBUSY，残留交给
       * reaper 的 pruneTempWorkflowFiles 兜底。 */
      void fs.rm(tmpFile, { force: true }).catch(() => undefined);
      return true;
    },
    promptId: () => promptId,
  });

  child.stdout.setEncoding("utf8");
  const stdoutParser = createCliEnvelopeParser({
    taskId,
    log,
    rawCli: appendRawCli,
    patched,
    finish,
    onPromptId: (id: string) => {
      promptId = id;
      s.promptToTask.set(id, taskId);
      /* 记 promptId 同样是「只在非终态行生效」的 compare-and-set：comfy-cli
       *  回传 prompt_id 之前，reaper 完全可能已按「QUEUED 超时 + 无 promptId」
       *  判过终态。此时若把行标回 RUNNING，终态就被改写、SSE 已关的流不会
       *  重开，用户看到的是永远「生成中…」。更新失败即说明本任务不再归我们，
       *  后续流程照旧由 reaper 的对账负责。 */
      void taskRepository
        .markRunning(taskId, id)
        .then((updated) => {
          if (!updated) {
            log(taskId, "warn", "任务已由其它路径收口，忽略本次 prompt_id 回传（不再改写终态）");
          }
        })
        .catch((markError: unknown) => {
          /* 落库失败要看得见（ISSUE #4268）：上面 updated=false 是 CAS 让位
           * （业务性，已 warn）；这里接的是 promise **拒绝**——SQLite busy 等
           * 真故障会让行停在 QUEUED/promptId=null，reaper 的「QUEUED 超时且无
           * promptId」规则可能把正在执行的任务误判孤儿。低频事件，逐条留痕。 */
          log(
            taskId,
            "warn",
            `markRunning 落库失败（状态推进受阻）：${sqliteAwareErrorText(markError, "markRunning 落库")}`,
          );
        });
    },
    onProgress: (
      progress: number,
      node?: {
        classType?: string;
        id: string;
        label?: string;
        max: number;
        value: number;
      },
    ) => {
      /* 进度同样落库（P3 §5 ADR §13-3C D1/D3）：SSE 已单源化走 DB，cli 路径
       *  的进度事件此前只发进程内 emitter——host 模式下界面全程 0% 的根因。
       *  CAS 语义在 updateProgress 内部（终态行不再改写），这里 fire-and-forget，
       *  形态对齐上方 onPromptId 的 markRunning 调用。 */
      void taskRepository.updateProgress(taskId, progress, node).catch((progressError: unknown) => {
        /* 进度落库失败要看得见（ISSUE #4268）：进度事件高频，只记每个任务的
         * 第一次失败防刷屏；持续失败时界面进度静默停在旧值，这条 warn 是唯一线索。 */
        if (!progressPersistWarned.has(taskId)) {
          progressPersistWarned.add(taskId);
          if (progressPersistWarned.size > 500) {
            progressPersistWarned.clear();
          }
          log(
            taskId,
            "warn",
            `进度落库失败（界面进度将停在旧值）：${sqliteAwareErrorText(progressError, "进度落库")}`,
          );
        }
      });
    },
  });
  child.stdout.on("data", stdoutParser.sink);

  // 实时透传 stderr：Python 的 traceback 一出现就进面板，而不是只在 close() 时汇总。
  // 行数上限 60（真实 traceback 一般 < 40 行）；click/Python 的
  // DeprecationWarning 噪声不占额度、计数后由 close 汇总，避免把真正的
  // 错误堆栈挤出面板。单行截断放宽到 400 字符（traceback 的路径很长）。
  // stderrSink.raw() 始终完整累积，close 时的 tail 汇总不受行数上限影响。
  const stderrSink = createCliStderrSink({ taskId, log, rawCli: appendRawCli });
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", stderrSink.sink);

  child.on("close", (code) => {
    clearTimeout(guard);
    cliProcs.delete(taskId);
    if (settled) {
      return;
    }
    settled = true;
    /* 用户取消杀掉的退出不是故障（ISSUE #4800）：退出码非 0 且无 envelope 正是
     * 「被 killProcessTree 收走」的必然形态，不能据此把行写成 FAILED——终态由
     * 取消路径落 CANCELLED。这里只留一行 info 说明退出去向，原文照常由取消
     * 路径的 persistRawCli 落库。 */
    if (isCancellingHere(taskId)) {
      log(taskId, "info", `comfy-cli 已随取消退出（code=${code}），终态由取消路径写入`);
      return;
    }
    const noisy = stderrSink.noisyWarningLines();
    if (noisy > 0) {
      log(
        taskId,
        "warn",
        `[comfy-cli stderr] 另有 ${noisy} 行 Python Deprecation/Syntax 警告（第三方库噪声，与执行结果无关）已省略`,
      );
    }
    const tail = tailWindow(stderrSink.raw().trim().split("\n"), 12).join("\n");
    /* 未收到 envelope 的退出是「结果丢失」的头号嫌疑路径：完整 stderr +
     * 未消费的 stdout 尾部一次性落 trace（面板仍是精简的 12 行）。 */
    trace("cli", taskId, `进程退出 code=${code}（未收到 envelope）`, {
      stderr: stderrSink.raw(),
      stdoutLeftover: stdoutParser.leftover(),
      promptId,
    });
    log(taskId, "error", `comfy-cli 进程已退出（code=${code}），未收到 envelope 事件`);
    fireAndForget(
      fail(taskId, promptId ?? "", `comfy-cli 异常退出（code=${code}）\n${tail || "(无 stderr)"}`),
      (e) => {
        cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 进程退出收口异常`)}`);
      },
    );
  });

  child.on("error", (err) => {
    if (settled) {
      return;
    }
    settled = true;
    clearTimeout(guard);
    cliProcs.delete(taskId);
    trace("cli", taskId, "进程启动失败", { error: err });
    log(taskId, "error", errorText(err, "comfy-cli 启动失败"));
    fireAndForget(fail(taskId, promptId ?? "", errorText(err, "comfy-cli 启动失败")), (e) => {
      cliWarn(`[comfyui] ${sqliteAwareErrorText(e, `fail(${taskId}) 启动失败收口异常`)}`);
    });
  });
}
