/**
 * `executor-dispatch.ts` — 唯一的派发循环：从库里领一行，交给 comfy-cli
 * ===========================================================================
 *
 * 为什么只有一条 pull（P3 §5 ADR §14 D1 的第二刀）
 * ------------------------------------------------
 * 这里此前有**两条**派发循环：
 *
 *   - Next 侧 `executor-scheduler.ts` 的 `processQueue()` —— 提交方把 Job
 *     `push` 进进程内存队列，再由出队 / 3s 心跳往前推；
 *   - host 侧 `scripts/executor-host.mjs` 的 `claimTickOnce()` —— 按
 *     `claimedBy` 从库里领行。
 *
 * 两条循环读的是两份真相（内存 vs 库），后果不止「代码重复」：
 *   1. `RUNNING` 的含义分裂——host 那片把行领走时库里已经是 `RUNNING`，而它可能
 *      还躺在内存队列里等空槽，那段窗口里状态栏的 `queued` 数出来是 0（4-B2 端到
 *      端实测到的；inline 那片等待的行仍是 `QUEUED`，计数没错）；
 *   2. 冷启动遗留在 `QUEUED` 的行只有 host 那条 pull 会救回来（inline 那条看不见
 *      库，只能等回收器按 30s 判死——那条规则本身也已被 ISSUE #1204 收窄）；
 *   3. 「谁负责起 ComfyUI」挂在内存队列的入队动作上（`enqueue()` 里那句
 *      `void connect()`），改成库驱动后必须一起搬进来，否则没人拉起。
 *
 * 现在两宿主共用本模块：Next 的 owner 是 `inline`、host 的是 `host`，领取谓词
 * 仍是 impl 里唯一的 `ownedBy()`。**领之前先确认本进程跑得动**（签字选定的形态）：
 * WS 没就绪就不领行，行留在 `QUEUED`，等就绪的下一拍再领——`QUEUED` 因此是健康的
 * 等待态，回收器不会来判死它（死信规则已收窄到「没有任何宿主片会领」的行，
 * ISSUE #1204；ComfyUI 冷启动那 30~120s 的窗口原先靠 `isComfyStarting()` 守卫兜，
 * 现在整类都不进候选集）。这样 `RUNNING` 就只剩一个意思：真的在跑。
 *
 * 启动点是**两处显式调用**（与 reaper 在 §14 D3 之后的形态同构，判据由
 * `tests/dispatch-startup-points.test.ts` 钉）：Next 侧
 * `src/instrumentation.ts` 的 nodejs 分支、host 侧 `scripts/executor-host.mjs`
 * 注入链之后。模块加载不起循环，避免「host 进程里也跑一条 inline 心跳」。
 *
 * §18.4 三选一：第三类（纯 Node 宿主可加载）——无 `server-only`、无 Node 内建
 * value import；DB 句柄与 owner 由宿主经 {@link configureDispatch} 注入，Next 侧
 * 未注入时走 dynamic import 兜底（与 reaper / enqueue 同一形态）。
 *
 * @module comfyui/executor-dispatch — 唯一的派发循环（领取 + 提交）
 */
import WebSocket from "ws";
import { errorText } from "~/lib/error-message";
import { isRecord } from "~/lib/is-record";
import { sqliteAwareErrorText } from "~/lib/sqlite/sqlite-error";
import { fireAndForget } from "~/lib/async/async-action";
import { AsyncMutex } from "~/lib/async/async-mutex";
import { logger } from "~/lib/core/logger";
import {
  MAX_CONCURRENCY,
  clearFinalize,
  forgetTaskFootprint,
  log,
  logWhileQueued,
  markDispatched,
  releaseDispatchSlot,
  resetLogsForRerun,
  setTaskTimeoutMs,
  state,
  takeQueuedEntries,
  touchAndEvict,
} from "./runner-state";
import type { Job, LogEntry } from "./runner-state";
import { executeViaComfyCli, sanitizeOutputNodeIds } from "./executor-cli";
import { connect } from "./executor-ws";
import { finalizeFailure } from "./executor-finalize";
import { registerQueueAnnounce, registerQueueKick } from "./executor-continuation";
import { externalQueueNotice, externalQueuePromptIds } from "./external-queue";
import { clampText, TASK_ERROR_MAX } from "../text-clamp";
import { summarizeWorkflowParams } from "./workflow-params-summary";
import { resolveTaskTimeoutMs } from "~/lib/workflow/workflow-timeout";
/* 生图暂停闸的判据（纯函数，宿主本就加载同一模块）与领取类型同源导入。 */
import {
  isImageTaskType,
  type TaskClaimMode,
  type TaskRepoImpl,
} from "../core/repository-task-impl";

/** 领取节拍。与 host 侧原 `CLAIM_TICK_MS` 同值（2s）：它是「安全网」的节奏，
 *  正常路径靠提交后与收口后的即时 kick，不靠等这一拍。 */
export const DISPATCH_TICK_MS = 2000;

/** 本模块要的那三条仓储能力（结构化最小，方便宿主注入自己的 impl 实例）。 */
export type DispatchRepo = Pick<
  TaskRepoImpl,
  | "claimNextQueued"
  | "peekNextQueued"
  | "getGenerationPauseState"
  | "findExecJob"
  | "finalizeFailure"
  | "listActivePromptIds"
  | "listQueuedIds"
>;

let repoOverride: DispatchRepo | null = null;
let ownerOverride: TaskClaimMode | null = null;
type DispatchQueueProbe = () => Promise<unknown>;
let queueProbeOverride: DispatchQueueProbe | null = null;

/** 宿主注入自带的 DB 句柄与归属声明（host 必调；Next 不调，走下方兜底）。
 *  `owner` 与 `createTaskRepoImpl(db, { owner })` 那次声明**必须同源**，
 *  否则领到的行与收口时的守卫判据不一致（同 reaper 那条约束）。
 *  `readComfyQueue` 只给测试 / 纯宿主替换 `/queue` 探测用；缺省懒加载 client。 */
export function configureDispatch(next: {
  owner?: TaskClaimMode;
  readComfyQueue?: DispatchQueueProbe;
  taskRepo?: DispatchRepo;
}): void {
  if (next.taskRepo) {
    repoOverride = next.taskRepo;
  }
  if (next.owner) {
    ownerOverride = next.owner;
  }
  if (next.readComfyQueue) {
    queueProbeOverride = next.readComfyQueue;
  }
}

async function readQueueSnapshot(): Promise<unknown> {
  if (queueProbeOverride) {
    return queueProbeOverride();
  }
  const { getComfyQueue } = await import("./client");
  return getComfyQueue();
}

/** 入队前读一次 `/queue`：发现不属于本应用未收口任务的外部 prompt 时，只在本
 *  任务日志与应用日志里提示（不驱逐、不阻断入队）。探测失败同样不阻断。 */
async function warnExternalQueueBeforeEnqueue(taskId: string, repo: DispatchRepo): Promise<void> {
  try {
    const [queue, ownPromptIds] = await Promise.all([
      readQueueSnapshot(),
      repo.listActivePromptIds(),
    ]);
    if (queue === null) {
      return;
    }
    const notice = externalQueueNotice(externalQueuePromptIds(queue, ownPromptIds).length);
    if (notice === null) {
      return;
    }
    log(taskId, "warn", notice);
    logger.warn(`[comfyui] ${notice}`);
  } catch (error) {
    logger.warn(
      `[comfyui] 入队前外部队列探测跳过（不阻断入队）：${errorText(error, "external queue")}`,
    );
  }
}

let warnedUnconfigured = false;

/** 返回 `null` = 纯 Node 宿主且尚未注入：本轮跳过（幂等，下一拍还会来），
 *  但留一行——「不注入却安静什么都不领」是最难查的那种死法（规范硬规则 4）。 */
async function resolveDispatch(): Promise<{
  owner: TaskClaimMode;
  repo: DispatchRepo;
} | null> {
  if (repoOverride && ownerOverride) {
    return { repo: repoOverride, owner: ownerOverride };
  }
  try {
    const { taskRepository } = await import("../core/repository");
    return { repo: taskRepository, owner: ownerOverride ?? "inline" };
  } catch (error) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      logger.warn(
        `[comfyui] dispatch 未注入 taskRepo 且 Next barrel 不可达，本轮跳过领取：${errorText(error, "resolveDispatch")}`,
      );
    }
    return null;
  }
}

/** 「WS 未就绪」那条一次性提示的判定目标：库里排在最前的那些行。
 *  领之前先读一眼（只读 id，不改状态）——不这么做就只能把提示打进应用日志，
 *  用户在执行日志面板上看到的仍是长时间静默。 */
const WAIT_HINT_LIMIT = 5;

/** 「等待连接」提示去重表的条目上限（ISSUE #4351）。键是 taskId，清空路径只有
 *  WS open 一条：ComfyUI 长期起不来（自动启动被闩锁抑制后不再重连）时，集合会
 *  随宕机期新进入提示窗口的任务只增不减。封顶后按插入序淘汰最旧键（复用
 *  `touchAndEvict`，与 runner-state 日志驻留、instrumentation 异常去重同一形态）；
 *  被淘汰的冷键最多再提示一行 warn，不会放大成刷屏。 */
export const WS_WAIT_LOGGED_MAX = 512;

async function hintWaitingTasks(repo: DispatchRepo, owner: TaskClaimMode) {
  const s = state();
  try {
    const ids = await repo.listQueuedIds(owner, WAIT_HINT_LIMIT);
    for (const id of ids) {
      if (s.wsWaitLogged.has(id)) {
        continue;
      }
      touchAndEvict(s.wsWaitLogged, id, true, WS_WAIT_LOGGED_MAX);
      logWhileQueued(
        id,
        "warn",
        "⏳ 等待 ComfyUI WebSocket 连接就绪；若 ComfyUI 未运行且已开启自动启动，将自动拉起并在此后继续执行…",
      );
    }
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "等待提示写入失败")}`);
  }
}

/** 「生图暂停闸挡路」提示的去重上限（ISSUE #5143），与 WS 等待表同形。 */
export const PAUSE_WAIT_LOGGED_MAX = 512;

/** 暂停闸挡住队首生图任务时，给排队任务写一条可读提示——此前整条队列静默卡住，
 *  任务行只有一句「本进程没有该任务的在飞执行」，用户与自动化都只能从「长时间
 *  不动」反推。形状与 `hintWaitingTasks` 一致，但用独立的去重表。 */
async function hintPausedTasks(repo: DispatchRepo, owner: TaskClaimMode) {
  const s = state();
  try {
    const ids = await repo.listQueuedIds(owner, WAIT_HINT_LIMIT);
    for (const id of ids) {
      if (s.pauseWaitLogged.has(id)) {
        continue;
      }
      touchAndEvict(s.pauseWaitLogged, id, true, PAUSE_WAIT_LOGGED_MAX);
      logWhileQueued(
        id,
        "warn",
        "⏳ 生图已暂停，等待在「队列」页恢复生成；视频 / 音频任务会在轮到生图任务后继续排队…",
      );
    }
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "暂停等待提示写入失败")}`);
  }
}

/** 一次领取尝试；返回领到并交棒给执行链的 taskId，没领到返回 null。
 *
 * 一个 tick 最多推进一个任务（`MAX_CONCURRENCY=1`）。**不抛**：调用点是定时器与
 * 收口后的续跑，任何异常都要变成「下一拍再来」而不是 unhandled rejection。
 *
 * 顺序即判据，三步都不许调：
 *   1. 就绪门控（WS OPEN）——不就绪就不领行，行留在 `QUEUED`；
 *   2. 槽位（本进程在飞数 < `MAX_CONCURRENCY`）——满了也不领，同样是 `QUEUED`；
 *   3. 领取（单语句原子，见 impl 的 `claimNextQueued`）→ 重建 Job → 提交。
 * 先领后判会把行翻成 `RUNNING` 却什么都不跑，那正是 §14 D1 要消灭的形态。
 *
 * `skipReadyGate` **只**给 `executor-host.mjs --claim-once` 那个契约/排障钩子用：
 * 它要验的是「领取与载荷重建的机械步骤」，而那在不跑真 ComfyUI 的机器上永远
 * 过不了就绪门控。常驻循环与提交后的 kick 都不传它。 */
/** 槽位判据与记账之间隔着 `await claimNextQueued`（ISSUE #3873）：常驻 tick 与
 *  收口后的 `kickQueue()` 并发进入时，双方都能通过 `pendingDispatch.size` 检查、
 *  各领一行 → 在飞数突破 `MAX_CONCURRENCY`。整段「检查 + 领取 + 记账」用进程内
 *  互斥串行化：真正的执行在 `executeViaComfyCli`（fire-and-forget）里，不占这把锁。
 *  互斥对象是纯 TS 的 `AsyncMutex`（无 Node 内建依赖），不破坏本模块的纯宿主形态。 */
const claimMutex = new AsyncMutex();

/** 领取前的门控（就绪 / 槽位 / 生图暂停闸）；返回 false 表示本轮不领。
 *  与领取互斥锁内的记账分开，避免把分支堆进同一条长函数。 */
async function gateBeforeClaim(
  s: ReturnType<typeof state>,
  repo: DispatchRepo,
  owner: TaskClaimMode,
  skipReadyGate: boolean | undefined,
): Promise<boolean> {
  if (skipReadyGate !== true && s.ws?.readyState !== WebSocket.OPEN) {
    // 就绪前不领行；顺手把拉起 ComfyUI 的触发点带起来（原来挂在入队动作上）。
    // 用 fireAndForget 而不是 `void connect()`：连接内部自己会重试，但「兜底通道
    // 之外还抛出来」的那一条要有名字地落一行 warn，而不是变成 unhandled rejection。
    fireAndForget(connect(), (err: unknown) => {
      logger.warn(`[comfyui] ${errorText(err, "就绪探测（连接 ComfyUI）失败")}`);
    });
    await hintWaitingTasks(repo, owner);
    return false;
  }
  if (s.pendingDispatch.size >= MAX_CONCURRENCY) {
    return false;
  }

  /* 生图暂停闸（ISSUE #5055）：暂停期间不领生图类排队任务——正在跑的那条
   * 照常收尾（本闸只挡「领新行」），恢复后由常驻循环按队列序继续。状态落库，
   * 重启后仍是库里那份。视频 / 音频任务不受影响；队首是生图任务时整拍不领
   * （FIFO 不跳发，队首让位给后面任务的那种「插队」不在本闸的语义里）。 */
  const pauseState = await repo.getGenerationPauseState();
  if (!pauseState.paused && s.pauseWaitLogged.size > 0) {
    /* 恢复后清表：下一轮再卡住时提示要能重新出现（ISSUE #5143）。 */
    s.pauseWaitLogged.clear();
  }
  if (pauseState.paused) {
    const next = await repo.peekNextQueued(owner);
    if (next !== null && isImageTaskType(next.type)) {
      await hintPausedTasks(repo, owner);
      return false;
    }
  }
  return true;
}

type ExecJobRow = {
  execPayload: unknown;
  params: unknown;
  workflowName: string;
};

/** 参考图装载计划：提交口已按 schema 收窄（端点 → 预设全量定义），
 *  这里只做库列的形状兜底——`params` 是 JSON 列，旧行 / 异常行形状不作保证；
 *  每个值须是带 steps 数组的对象，脏键丢弃（执行期该端点回落裸 LoadImage）。 */
function parseLoaderPlan(paramsRaw: unknown): Job["loaderPlan"] | undefined {
  const planRaw = isRecord(paramsRaw) ? paramsRaw.referenceLoaderPlan : undefined;
  if (!isRecord(planRaw)) {
    return undefined;
  }
  let loaderPlan: NonNullable<Job["loaderPlan"]> | undefined;
  for (const [key, value] of Object.entries(planRaw)) {
    if (isRecord(value) && Array.isArray(value.steps)) {
      /* 形状已粗检（对象 + steps 数组）；权威判据在提交口的 zod schema。 */
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 类型层无法表达此处形状（测试夹具或边界已自行校验），刻意断言
      (loaderPlan ??= {})[key] = value as NonNullable<Job["loaderPlan"]>[string];
    }
  }
  return loaderPlan;
}

/** 由库里那一行重建执行载荷 Job（超时、参考图载荷计划、UI / API 两形态）。 */
function buildDispatchJob(taskId: string, row: ExecJobRow): Job {
  const paramsRaw = row.params;
  /* 按工作流独立超时：入队时已解析并写进 params，这里只做
   * 形状兜底（老行 / 脏行回退全局）。两份消费者（Job 与 WS 看门狗）同源。 */
  const timeoutMs = resolveTaskTimeoutMs(paramsRaw);
  setTaskTimeoutMs(taskId, timeoutMs);
  const overridesRaw = isRecord(paramsRaw) ? paramsRaw.workflowInputs : undefined;
  const loaderPlan = parseLoaderPlan(paramsRaw);
  /* 部分执行目标（调试，comfy-cli `--output-node-ids`）：schema 在提交口已收窄成
   * string[]，这里再过一次清洗 —— `params` 是库里的一列 JSON，旧行 / 异常行形状
   * 不作保证；清完为空等价于「不传」= 整图执行。 */
  const outputNodeIds = sanitizeOutputNodeIds(
    isRecord(paramsRaw) ? paramsRaw.outputNodeIds : undefined,
  );
  /* 执行载荷两形态：工作流库的行是 RAW UI 格式（有 `nodes`），
   * 口型通道这类直接由 API 格式图入队的行没有 `nodes`。UI 形态走 `rawJson`
   *（comfy-cli 做 UI→API 转换），API 形态走 `prompt`（原样提交）——
   * 两者在 `executeViaComfyCli` 里本来就是两条分支，这里只负责把载荷放到
   * 对应字段上；拿错字段的表现是「UI 图被当 API 图直接提交」而不是报错。 */
  const payload = row.execPayload;
  const isUiGraph = isRecord(payload) && Array.isArray(payload.nodes);
  const isApiGraph = isRecord(payload) && !isUiGraph;
  return {
    taskId,
    timeoutMs,
    workflowName: row.workflowName,
    ...(isApiGraph ? { prompt: payload } : { rawJson: payload }),
    overrides: Array.isArray(overridesRaw) ? overridesRaw : undefined,
    ...(loaderPlan === undefined ? {} : { loaderPlan }),
    ...(outputNodeIds === undefined ? {} : { outputNodeIds }),
  };
}

/** 把本次提交的输入参数与工作流完整参数记进任务日志（排障现场）。 */
function logDispatchJob(taskId: string, job: Job, payload: unknown): void {
  /* 完整输入参数入日志（原 `processQueue` 里那条）：任务日志是复现与排障的唯一
   * 现场，本次提交的 workflowInputs 全量进日志，执行面板与历史回放都能看到
   * 当时到底填了什么。**按任务错误列的预算截断**：overrides
   * 里可能有无上限的大字符串（画布端口值），全量进日志会落出 MB 级单行随
   * persistLogs 落库——完整参数仍在 task.params 里，日志只是排障现场。 */
  if (job.overrides !== undefined && job.overrides.length > 0) {
    const text = clampText(JSON.stringify(job.overrides, null, 2), {
      maxLength: TASK_ERROR_MAX,
      annotation: "已截断，完整参数见任务记录",
    });
    log(taskId, "info", `输入参数（workflowInputs，${job.overrides.length} 项）：\n${text}`);
  }
  /* 工作流本身的完整参数：上面那条只落工坊覆盖的 workflowInputs，
   * 看不到图里节点自带的其它参数（采样步数 / cfg / 模型名 / 分辨率选择器的比例·
   * 像素·倍数…）。这里把执行载荷逐节点归一成命名参数再补一条，排障时能看到
   * 「这张图实际带的所有参数」。长文本缩略、说明节点跳过、按错误列预算截断。 */
  const paramNodes = summarizeWorkflowParams(payload);
  if (paramNodes.length > 0) {
    const paramsText = clampText(JSON.stringify(paramNodes, null, 2), {
      annotation: "已截断，完整参数见任务记录",
      maxLength: TASK_ERROR_MAX,
    });
    log(taskId, "info", `工作流完整参数（${String(paramNodes.length)} 个节点）：\n${paramsText}`);
  }
}

export async function claimAndDispatchOnce(options?: {
  skipReadyGate?: boolean;
}): Promise<string | null> {
  return claimMutex.run(() => claimAndDispatchOnceInner(options));
}

async function claimAndDispatchOnceInner(options?: {
  skipReadyGate?: boolean;
}): Promise<string | null> {
  const s = state();
  const resolved = await resolveDispatch();
  if (!resolved) {
    return null;
  }
  const { repo, owner } = resolved;

  if (!(await gateBeforeClaim(s, repo, owner, options?.skipReadyGate))) {
    return null;
  }

  let claimed: Array<string>;
  try {
    claimed = await repo.claimNextQueued(owner, 1);
  } catch (error) {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(error, "领取队列任务失败")}`);
    return null;
  }
  const taskId = claimed[0];
  if (taskId === undefined) {
    return null;
  }

  markDispatched(taskId);
  /* 领到手 = 这一轮的执行起点，原来在 `enqueue()` 里做的四件记账搬到这里（第二刀）：
   *   · `settled` / `finalized` 两把一次性锁要清，否则同一个 taskId 重跑时新的
   *     终态会被上一轮的标记挡住；
   *   · 日志缓冲重开，但**接上本轮排队期写下的行**（`takeQueuedEntries`）。清成空
   *     数组会连带抹掉「⏳ 等待 ComfyUI WebSocket 连接就绪…」，而回收器不再兜底判死
   *     排队行之后（ISSUE #1204），那句是唯一说明「这条在等什么」的出口（#1206）；
   *   · `startedAt` 记时刻，完成时那句「总耗时 Xs」以它为基准（库里另有一列
   *     `claimedAt` 给状态栏用，两者同刻）。 */
  s.settled.delete(taskId);
  clearFinalize(taskId);
  s.logs.set(taskId, takeQueuedEntries(taskId));
  /* 增量日志表同步清场（#4605）：内存缓冲的重开只管本进程视图，跨进程读的
   * `taskLog` 表要单独删掉上一轮的行，新轮次从干净的表开始追加。 */
  await resetLogsForRerun(taskId);
  s.startedAt.set(taskId, Date.now());
  log(
    taskId,
    "info",
    `任务已从队列领取（本进程在飞：${s.pendingDispatch.size}/${MAX_CONCURRENCY}）`,
  );

  try {
    const row = await repo.findExecJob(taskId);
    if (!row?.execPayload) {
      /* 行没有执行载荷 = 建行异常（或本刀之前的历史 host 行）。判失败并留可见原因，
       * 不许变 RUNNING 僵尸——host 片的 reaper 是这条的兜底，主动收口更快也更准。 */
      log(taskId, "error", "任务缺少执行载荷（execPayload），无法提交给 ComfyUI");
      await repo.finalizeFailure(taskId, "任务缺少执行载荷（execPayload），无法提交给 ComfyUI");
      releaseDispatchSlot(taskId);
      return taskId;
    }

    const job = buildDispatchJob(taskId, row);
    logDispatchJob(taskId, job, row.execPayload);

    await warnExternalQueueBeforeEnqueue(taskId, repo);
    /* fire-and-forget + `.catch`：`executeViaComfyCli` 若 reject（resolveComfyBase
     * throw、writeFile EACCES、spawn ENOENT…），不兜住就是 unhandled rejection，
     * 而在飞记账会永远占着那个槽（界面表现：任务永远 QUEUED 0%）。 */
    void executeViaComfyCli(job).catch(async (error: unknown) => {
      const msg = error instanceof Error ? error.message : String(error);
      log(taskId, "error", `工作流启动异常：${msg}`);
      try {
        await finalizeFailure(taskId, "", msg);
      } catch (finalizeError) {
        /* finalizeFailure 自己也可能抛（数据库挂了）：不再嵌 catch，只归还槽位。
         * 这里**刻意不再立刻领一次**——走到这一支的含义就是「库此刻写不进去」，
         * 在它上面自旋只会把每一次领取都变成一次失败；下一拍（2s 的常驻循环）
         * 再试才是有退避的推进。 */
        log(taskId, "error", errorText(finalizeError, "finalizeFailure 二次失败"));
        releaseDispatchSlot(taskId);
      }
    });
  } catch (error) {
    /* 领取后的兜错（#4410）：行已翻 RUNNING、槽位已记账（markDispatched 在前），
     * findExecJob / finalizeFailure 在这里 reject 一次（SQLite busy 超预算、磁盘 IO）
     * 若不兜住，槽位永不归还 —— 常驻循环从此在 `pendingDispatch.size >= 1` 早退，
     * reaper 又把这条当「仍被本进程认领」永久跳过，队列整体停摆（唯一恢复手段是
     * 手动取消或重启进程）。这里不再补写库（此刻多半写不进去，与下方
     * fire-and-forget 的 catch 同口径）：摘干净内存足迹，让 reaper 下一轮按
     * 「无人认领的 RUNNING」接管这一行；下一拍继续领新任务。 */
    log(taskId, "error", errorText(error, "领取后处理失败：已归还槽位，交回收器接管"));
    forgetTaskFootprint(taskId);
  }

  return taskId;
}

type DispatchGlobal = {
  handle: ReturnType<typeof setInterval> | null;
};

declare global {
  var comfyDispatchV1: DispatchGlobal | undefined;
}

const dispatchState: DispatchGlobal = (globalThis.comfyDispatchV1 ??= {
  handle: null,
});

/**
 * 起常驻领取循环。**由宿主显式调用**（与 `startReaper()` 同一形态）：Next 侧
 * `src/instrumentation.ts` 一处、host 侧 `scripts/executor-host.mjs` 一处。
 *
 * 幂等：`handle` 已在就直接返回（Next 的 HMR、host 的重复调用都安全）。
 * 节拍是安全网：即时推进靠提交后与收口后的 `kickQueue()`（同一条
 * `claimAndDispatchOnce`），所以这里不需要很快。
 */
export function startDispatchLoop(intervalMs = DISPATCH_TICK_MS): void {
  if (dispatchState.handle) {
    return;
  }
  dispatchState.handle = setInterval(() => {
    fireAndForget(claimAndDispatchOnce(), (err: unknown) => {
      logger.warn(`[comfyui] ${sqliteAwareErrorText(err, "领取循环异常（下一轮重试）")}`);
    });
  }, intervalMs);
  /* `unref()`：常驻后台职责不该把事件循环吊住（dev server 关停能自然退出）。 */
  dispatchState.handle.unref();
}

/** 停循环（测试与关停路径用；生产里没有调用方就不假装需要）。 */
export function stopDispatchLoop(): void {
  if (dispatchState.handle) {
    clearInterval(dispatchState.handle);
    dispatchState.handle = null;
  }
}

/* 把「收口后继续领下一个」注册进叶子总线（唯一注册点，规范 12.7 断环）：
 * 收口侧（finalize / ws）只调 `kickQueue()`，不 import 本模块，依赖方向单向。
 * 放在模块体而不是函数里：注册必须先于任何收口发生。 */
registerQueueKick(() => {
  fireAndForget(claimAndDispatchOnce(), (err: unknown) => {
    logger.warn(`[comfyui] ${sqliteAwareErrorText(err, "续跑领取失败（下一拍由常驻循环再试）")}`);
  });
});

/** 广播给「本归属片里还在 `QUEUED` 的任务」的行数上限。
 *  `MAX_CONCURRENCY=1`，正常情况下一次只有个位数在排队；上限是为了不让一条
 *  坏消息在极端积压下变成 N 次整表写。 */
const ANNOUNCE_LIMIT = 20;

async function announceWaiting(msg: string, level: LogEntry["level"]): Promise<void> {
  const resolved = await resolveDispatch();
  if (!resolved) {
    return;
  }
  const ids = await resolved.repo.listQueuedIds(resolved.owner, ANNOUNCE_LIMIT);
  for (const id of ids) {
    logWhileQueued(id, level, msg);
  }
}

/* 同一个叶子总线、第二种注册：通道层（executor-ws）在 ComfyUI 自动启动的每个
 * 节点上要说「你在等什么」，而「谁还在排队」只有本模块知道（内存队列没了之后，
 * 排队的真相在库里）。 */
registerQueueAnnounce(announceWaiting);
