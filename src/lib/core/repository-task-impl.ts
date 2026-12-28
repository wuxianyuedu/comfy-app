/**
 * `repository-task-impl.ts` — Task 仓储**执行链侧** 17 个方法的实现（工厂）
 * ===========================================================================
 *
 * P3 §5 第 1 期·Phase 2-A-1：从 `repository-task.ts` 抽出的 exec 侧 SQL 主体，
 * 让 Next 与未来的 `scripts/executor-host.mjs` 用**同一份实现**、只是把 `db`
 * 从各自的 drizzle 客户端传进来。设计依据见 P3 §5 ADR 附录（`docs/superpowers/specs/`
 * 目录下 `p3-phase2-executor-host-design.md`）§11.1。
 *
 * 为什么走「impl + delegate」而不是「把类参数化 db」：
 *   · 现 `repository-task.ts` 里的 `TaskRepository` class  extends 基类
 *     `DrizzleRepository<Task>`，基类也静态引 `db`；把整条构造链改成 db-param
 *     会波及全部 12 个 repository-\*.ts 子类，是「数据层整体双宿主」议题
 *     （ADR §11 明确不做）。
 *   · exec 链**只用**这 12 个方法，它们全部是普通 `.select()/.update()/.insert()`
 *     的 drizzle builder，**没有一个**走 relational query（`db.query.task.findMany`），
 *     所以抽出来的 scope 很小、破坏面为零。relational 那三个方法（`findById`
 *     / `listByUser` / `findByProject`）留在 `repository-task.ts`，是 UI 列表
 *     卡与详情页专用，host 侧完全不需要。
 *
 * 为什么不孪生（§12.12 判据：逐行重合 ≥75% 且两边 ≥60 行）：SQL 主体只活在
 * 本文件；`repository-task.ts` 对应 12 个方法各 delegate 一行 `(id, ...) =>
 * impl.xxx(id, ...)`，形态与本文件的 select/where 完全不同——`check-code-
 * duplication.cjs` 逐行比对不会命中。
 *
 * §18.4 三选一：本模块走第三类（纯 Node 宿主），无 `import "server-only"`；
 * 依赖 `~/server/db/schema`（drizzle 表定义、无 server-only 内部）+ `drizzle-orm`
 * + `../task-state`（纯常量）+ `./repository-task-impl-types`（本地类型）。
 * 顶层**没有** Node 内建 value import，因此不进 scanner 的 `nodeImports` /
 * `unguarded`；登记 PURE_NODE_HOSTS 只是**给未来**「impl 里若加了 node: 前缀
 * import」留的锚，当前 scanner 视角不严格必要。
 */
import { and, eq, notInArray, sql } from "drizzle-orm";

import { TERMINAL_TASK_STATUSES } from "../task-state";
import { isVideoMode } from "~/lib/workflow/workflow-exposed-params";
import {
  parseJsonColumn,
  parseNullableJsonColumn,
  parseOptionalJsonColumn,
  task,
  taskImage,
} from "~/server/db/schema";
import { createTaskLogSection } from "./repository-task-impl-logs";
import { createQueueScanSection } from "./repository-task-impl-queue-scan";
import {
  isOwnedBy,
  ownedBy,
  type TaskClaimMode,
  type TaskWriteOutcome,
} from "./repository-task-impl-ownership";

/* 归属守卫与「写入结果」四态（#6444 拆件）：主工厂与队列扫描段共用同一份，
 * 本文件原样再导出，`~/lib/core/repository-task-impl` 的导入面零改动。 */
export type {
  GenerationPauseState,
  TaskClaimMode,
  TaskWriteOutcome,
} from "./repository-task-impl-ownership";

import type { TaskRepoDb } from "./repository-task-impl-types";

/**
 * 终态集合的 SQL 形态：由 `~/lib/task-state` 的唯一定义摊平而来。
 *
 * 与 `repository-task.ts` 里同名 const 各留一份的原因：本文件不能从
 * `repository-task.ts` import——那条路会把 `import "server-only"`（在
 * `repository-task.ts` 顶层）带进 host 的加载链、throw。摊平逻辑一行、
 * 且**判据的唯一定义**在 `../task-state` 的 `TERMINAL_TASK_STATUSES`，
 * 两边只是各自的 `[...tuple]`，语义与来源同步。
 */
const TERMINAL_STATES: Array<string> = [...TERMINAL_TASK_STATUSES];

/** 音频类模式码（T2A / T2M / T2S，见 `model-mode-contract` 的音频三档）：
 *  暂停是「生图」闸，不该拦住音频生成。 */
const AUDIO_MODE_RE = /^(?:t2a|t2m|t2s)$/i;

/** 该任务类型是否属于**生图**（暂停闸的作用面）：视频 / 音频之外的模式
 *  （T2I / I2I 这类）都算生图。判据只看模式码——视频族复用 `isVideoMode`，
 *  不另抄一份前缀表。 */
export function isImageTaskType(type: string): boolean {
  return !isVideoMode(type) && !AUDIO_MODE_RE.test(type.trim());
}

export type FinalizeJsonData = {
  params: unknown;
  resultImages: unknown;
  workflowSnapshot?: unknown;
};

export type FinalizeImageRow = {
  height?: number | null;
  isCover: boolean;
  localPath: string;
  mediaType: string;
  seed: string | null;
  sortIndex: number;
  width?: number | null;
};

export type ProgressNodeSnapshot = {
  classType?: string;
  id: string;
  label?: string;
  max: number;
  value: number;
};

function finalizeJsonFields(
  taskId: string,
  data: FinalizeJsonData,
): Partial<typeof task.$inferInsert> {
  const fields: Partial<typeof task.$inferInsert> = {
    resultImages: parseNullableJsonColumn("task.resultImages", data.resultImages, taskId),
    params: parseJsonColumn("task.params", data.params, taskId),
  };
  if (data.workflowSnapshot !== undefined) {
    fields.workflowSnapshot = parseOptionalJsonColumn(
      "task.workflowSnapshot",
      data.workflowSnapshot,
      taskId,
    );
  }
  return fields;
}

/** 收口写入的共用守卫：终态不再被改写 + 只动自己那一片（ADR §14 D4）。 */
function writeGuard(taskId: string, owner: TaskClaimMode) {
  return and(eq(task.id, taskId), notInArray(task.status, TERMINAL_STATES), ownedBy(owner));
}

/** 「第一次转到 RUNNING 时把开始时刻定格」的 SET 片段（P3 §5 ADR §14 D1 的 4-B2）。
 *  进度帧每几秒一发，只有第一条把 `claimedAt` 从 NULL 落成时刻，之后的都不
 *  刷新——否则「已运行」永远接近零。
 *  参数给 **ISO 字符串而不是 `Date`**（实测两条都踩过才定下来）：`sql` 模板里的
 *  值**不走**该列的 `toDriver`（那是给 `.set()` 直接赋值用的），而 node:sqlite
 *  与 libsql / better-sqlite3 都只能绑 primitive——给 `Date` 会死在
 *  `SQLite3 can only bind numbers, strings, …`。ISO 文本正是本列 `toDriver` 的
 *  产物，所以两种写法落库的形态一致。 */
function claimStamp() {
  return sql`COALESCE(${task.claimedAt}, ${new Date().toISOString()})`;
}

/** 「0 行受影响」时的原因分类——只在输掉的那条路径上多付一次读。 */
async function classifySkipped(
  db: TaskRepoDb,
  taskId: string,
  owner: TaskClaimMode,
): Promise<TaskWriteOutcome> {
  const rows = await db
    .select({ status: task.status, claimedBy: task.claimedBy })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1);
  const row = rows[0];
  if (!row) {
    return "skipped-missing";
  }
  if (!isOwnedBy(row.claimedBy, owner)) {
    return "skipped-not-owned";
  }
  return "skipped-terminal";
}

/** executor-finalize 收口时读归属与请求参数（projectId / params / prompt /
 *  negativePrompt / workflowName / referenceImages / createdAt / userId）。 */
async function findExecutionMeta(
  db: TaskRepoDb,
  taskId: string,
): Promise<{
  createdAt: Date;
  negativePrompt: string | null;
  params: unknown;
  projectId: string | null;
  prompt: string;
  referenceImages: unknown;
  userId: string;
  workflowName: string;
} | null> {
  const rows = await db
    .select({
      projectId: task.projectId,
      params: task.params,
      prompt: task.prompt,
      negativePrompt: task.negativePrompt,
      workflowName: task.workflowName,
      referenceImages: task.referenceImages,
      createdAt: task.createdAt,
      userId: task.userId,
    })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * 进度回写（顺带把行标成 RUNNING）：**只在非终态、且归本宿主的行上生效**。
 *
 * 判据与旧注释一致（`repository-task.ts` 里原 JSDoc 完整解释过）：执行
 * 路径异步，ComfyUI 的 WS progress 帧与本任务被别的路径收口可能交错；一条
 * 收口之后迟到的进度回写会把行从 SUCCEEDED/FAILED/CANCELLED 打回 RUNNING、
 * SSE 客户端就永远卡在「生成中…」。返回是否真的更新了行。
 *
 * `node`（P3 §5 ADR §13-3C D1）是当前执行节点快照，SSE 纯轮询化后画布
 * 「当前节点 + 步数」只能从 DB 读；`undefined` = 本帧无节点信息，**不覆写**
 * 原值（保留上一个节点，标签不闪没）。
 */
async function updateProgress(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  pct: number,
  node?: ProgressNodeSnapshot,
): Promise<boolean> {
  const updated = await db
    .update(task)
    .set({
      progress: pct,
      status: "RUNNING",
      claimedAt: claimStamp(),
      ...(node === undefined
        ? {}
        : { progressNode: parseJsonColumn("task.progressNode", node, taskId) }),
    })
    .where(writeGuard(taskId, owner))
    .returning({ id: task.id });
  return updated.length > 0;
}

/** 记下 promptId 并标 RUNNING（守卫同 updateProgress：非终态 + 归本宿主）。
 *  `claimedAt` 同上用 COALESCE 定格：inline 的 raw 路径常常要等整轮跑完才拿到
 *  promptId，若这里无条件覆写，「已运行」会从收尾那一刻重新开始。 */
async function markRunning(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  promptId: string,
): Promise<boolean> {
  const updated = await db
    .update(task)
    .set({ status: "RUNNING", promptId, claimedAt: claimStamp() })
    .where(writeGuard(taskId, owner))
    .returning({ id: task.id });
  return updated.length > 0;
}

/** 成功收口：写 SUCCEEDED + progress=100 + finishedAt；有 workflowSnapshot
 *  时一并落，允许后续按产物完整复现（种子已经在 resultImages / params 里）。
 *  受 `writeGuard` 约束：已终态的行与不归本宿主的行都不改写（ADR §14 D4）。 */
async function finalizeSuccess(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  data: FinalizeJsonData,
): Promise<TaskWriteOutcome> {
  const updated = await db
    .update(task)
    .set({
      status: "SUCCEEDED",
      progress: 100,
      finishedAt: new Date(),
      ...finalizeJsonFields(taskId, data),
    })
    .where(writeGuard(taskId, owner))
    .returning({ id: task.id });
  return updated.length > 0 ? "written" : classifySkipped(db, taskId, owner);
}

/** 成功收口 + 产物行同事务：原先 finalizeSuccess 提交后 createImages 若失败
 *（如 DB 忙超时），任务已是 SUCCEEDED 但 TaskImage 0 行——画廊里该任务无产物
 *  且无补写路径。两写同为同连接纯 DB 写，收进一个 immediate 事务：任一失败
 *  整体回滚，任务保持 RUNNING，由回收器下一轮对账（writeGuard 的归属/终态
 *  判据不变）。 */
async function finalizeSuccessWithImages(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  data: FinalizeJsonData,
  images: Array<FinalizeImageRow>,
): Promise<TaskWriteOutcome> {
  return db.transaction(
    async (tx) => {
      const updated = await tx
        .update(task)
        .set({
          status: "SUCCEEDED",
          progress: 100,
          finishedAt: new Date(),
          ...finalizeJsonFields(taskId, data),
        })
        .where(writeGuard(taskId, owner))
        .returning({ id: task.id });
      if (updated.length === 0) {
        return classifySkipped(db, taskId, owner);
      }
      if (images.length > 0) {
        await tx.insert(taskImage).values(
          images.map((im) => ({
            taskId,
            localPath: im.localPath,
            sortIndex: im.sortIndex,
            isCover: im.isCover,
            mediaType: im.mediaType,
            seed: im.seed,
            width: im.width ?? null,
            height: im.height ?? null,
          })),
        );
      }
      return "written" as const;
    },
    { behavior: "immediate" },
  );
}

/** 失败收口：写 FAILED + error + finishedAt；`validationErrors` 空数组与
 *  undefined 都归一存 null，非空才 stringify。
 *
 *  守卫前这里是**无条件 UPDATE**：host 把用户取消的行 SIGKILL 之后，被杀进程
 *  的 close 回调会走到这里，把 `CANCELLED` 改写回 `FAILED`（用户体感「点了
 *  取消却显示失败」）。见 ADR §14 签字前核实的事实 2。 */
type FinalizeFailureInput = {
  db: TaskRepoDb;
  error: string;
  owner: TaskClaimMode;
  status: "FAILED" | "TIMEOUT";
  taskId: string;
  validationErrors?: Array<unknown> | undefined;
};

async function finalizeFailureStatus(input: FinalizeFailureInput): Promise<TaskWriteOutcome> {
  const { db, owner, taskId, status, error, validationErrors } = input;
  const updated = await db
    .update(task)
    .set({
      status,
      error,
      validationErrors:
        validationErrors !== undefined && validationErrors.length > 0
          ? JSON.stringify(validationErrors)
          : null,
      finishedAt: new Date(),
    })
    .where(writeGuard(taskId, owner))
    .returning({ id: task.id });
  return updated.length > 0 ? "written" : classifySkipped(db, taskId, owner);
}

async function finalizeFailure(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  error: string,
  validationErrors?: Array<unknown>,
): Promise<TaskWriteOutcome> {
  return finalizeFailureStatus({ db, error, owner, status: "FAILED", taskId, validationErrors });
}

/** 超时收口：与失败同形，但状态写成显式 `TIMEOUT`，让任务/镜头/run 能如实
 *  显示「超时」而不是笼统的「失败」。 */
async function finalizeTimeout(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  error: string,
): Promise<TaskWriteOutcome> {
  return finalizeFailureStatus({ db, error, owner, status: "TIMEOUT", taskId });
}

/** 用户取消：写 CANCELLED + finishedAt。
 *
 * **归属例外的唯一一处**（ADR §14 D4）：取消这个动作只活在 Next 进程里，而
 * host 名下的行也必须能被取消，所以这里刻意不叠 `ownedBy(owner)`——叠了就等于
 * 把「Next 取消 host 任务」这条合法路径堵死。跨归属的只有**状态标记**：
 * 「kill 在飞执行」仍归 owner 自己做（host 的 `reconcileCancelled` /
 * inline 的自己名下 `cliProcs`），非 owner 不越界碰执行细节。
 *
 * 终态守卫照常叠：对已结束的任务点取消不该把 SUCCEEDED 翻成 CANCELLED。 */
async function cancel(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
): Promise<TaskWriteOutcome> {
  const updated = await db
    .update(task)
    .set({ status: "CANCELLED", finishedAt: new Date() })
    .where(and(eq(task.id, taskId), notInArray(task.status, TERMINAL_STATES)))
    .returning({ id: task.id });
  return updated.length > 0 ? "written" : classifySkipped(db, taskId, owner);
}

/** reaper 判决后的收口：从 ComfyUI 的 /history、/queue 对账回来才落，
 *  所以状态由调用方指定（SUCCEEDED 或 FAILED）、error 允许 null。
 *  受 `writeGuard` 约束：reaper 的 repo 实例 owner 必须与 `configureReaper`
 *  传的 owner 同源，否则这里会静默 skip（判成 `skipped-not-owned`）。 */
async function finalizeFromReaper(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  status: "SUCCEEDED" | "FAILED",
  error: string | null,
): Promise<TaskWriteOutcome> {
  const updated = await db
    .update(task)
    .set({ status, finishedAt: new Date(), error })
    .where(writeGuard(taskId, owner))
    .returning({ id: task.id });
  return updated.length > 0 ? "written" : classifySkipped(db, taskId, owner);
}

/** 用户取消路径的前置判：只取 status 与 promptId 两列，避免把 workflowSnapshot /
 *  logs 这种大字段拉回来。 */
async function findStatusAndPromptById(
  db: TaskRepoDb,
  taskId: string,
): Promise<{ promptId: string | null; status: string } | null> {
  const rows = await db
    .select({ status: task.status, promptId: task.promptId })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1);
  return rows[0] ?? null;
}

/** 任务日志整包回写（`runner-state.persistLogs` 的落库边）。
 *  **不在这里吞错**：`runner-state.persistLogs` 的 catch +
 *  `deps.log.warn` 镜像通道就是为这次失败设计的——在这里 `.catch(→undefined)`
 *  会让那条告警路径成为死代码，落库失败彻底无声。日志面板的内存视图仍完整，
 *  这一次没持久化不影响业务，但故障必须经上层镜像通道可见。
 *
 *  只带归属守卫、**不带终态守卫**：收口之后仍会有尾随日志（耗时、产物路径、
 *  取消原因），按终态挡掉就等于把失败原因从面板上抹掉——那条正是排障要看的。 */
async function replaceLogs(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  logs: Array<unknown>,
): Promise<void> {
  await db
    .update(task)
    .set({ logs: parseJsonColumn("task.logs", logs, taskId) })
    .where(and(eq(task.id, taskId), ownedBy(owner)));
}

/** comfy-cli 完整原文整包落库（P3 §5 ADR §14 D1 的 4-B2：「查看完整输出」
 *  此前只有执行进程自己看得见）。
 *  守卫形态与 `replaceLogs` 同族——**只带归属、不带终态**：被 kill 的 cli 在
 *  收尾时还会吐出行，而那些正是「取消后为什么这样」的现场。
 *  与 `replaceLogs` 分开而不是并成一条 UPDATE：日志走 200ms 防抖、每几秒一次，
 *  原文整包可以到几千行，跟着防抖重写等于白写几十遍。这里不吞错——`persistRawCli`
 *  那一层统一决定失败怎么露出来。 */
async function replaceRawCli(
  db: TaskRepoDb,
  owner: TaskClaimMode,
  taskId: string,
  lines: Array<string>,
): Promise<void> {
  await db
    .update(task)
    .set({ rawCli: parseJsonColumn("task.rawCli", lines, taskId) })
    .where(and(eq(task.id, taskId), ownedBy(owner)));
}

/** 「查看完整输出」入口的行读（跨归属：这是给用户看的读，不是执行侧的写）。
 *  只取这一列，别的字段调用方一个都不需要。 */
async function findRawCli(db: TaskRepoDb, taskId: string): Promise<Array<string> | null> {
  const rows = await db
    .select({ rawCli: task.rawCli })
    .from(task)
    .where(eq(task.id, taskId))
    .limit(1);
  const value = rows[0]?.rawCli;
  if (!Array.isArray(value)) {
    return null;
  }
  const lines: Array<string> = [];
  for (const item of value) {
    if (typeof item !== "string") {
      return null;
    }
    lines.push(item);
  }
  return lines;
}

/** 归属谓词——领取（`claimNextQueued`）与 reaper 分片（`listStale*` 的 `owner`）
 *  共用同一条判据：host 只碰显式 `'host'` 的行；inline 碰 NULL（历史行与未带
 *  归属的建行）与 `'inline'`。两侧共用防的是「领取看得见、回收看不见」这类
 *  归属漂移：一条行的归属判定必须全局只有一个定义。 */
export function createTaskRepoImpl(db: TaskRepoDb, options: { owner: TaskClaimMode }) {
  const { owner } = options;
  return {
    ...createQueueScanSection(db, owner),
    findExecutionMeta: (taskId: string) => findExecutionMeta(db, taskId),
    updateProgress: (taskId: string, pct: number, node?: ProgressNodeSnapshot) =>
      updateProgress(db, owner, taskId, pct, node),
    markRunning: (taskId: string, promptId: string) => markRunning(db, owner, taskId, promptId),
    finalizeSuccess: (taskId: string, data: FinalizeJsonData) =>
      finalizeSuccess(db, owner, taskId, data),
    finalizeSuccessWithImages: (
      taskId: string,
      data: FinalizeJsonData,
      images: Array<FinalizeImageRow>,
    ) => finalizeSuccessWithImages(db, owner, taskId, data, images),
    finalizeFailure: (taskId: string, error: string, validationErrors?: Array<unknown>) =>
      finalizeFailure(db, owner, taskId, error, validationErrors),
    finalizeTimeout: (taskId: string, error: string) => finalizeTimeout(db, owner, taskId, error),
    cancel: (taskId: string) => cancel(db, owner, taskId),
    finalizeFromReaper: (taskId: string, status: "SUCCEEDED" | "FAILED", error: string | null) =>
      finalizeFromReaper(db, owner, taskId, status, error),
    findStatusAndPromptById: (taskId: string) => findStatusAndPromptById(db, taskId),
    replaceLogs: (taskId: string, logs: Array<unknown>) => replaceLogs(db, owner, taskId, logs),
    replaceRawCli: (taskId: string, lines: Array<string>) =>
      replaceRawCli(db, owner, taskId, lines),
    findRawCli: (taskId: string) => findRawCli(db, taskId),
    /* 任务日志增量三件套住在隔壁的 repository-task-impl-logs.ts。 */
    ...createTaskLogSection(db),
  };
}

/** impl 返回对象的形状；`repository-task.ts` 里 delegate 用
 *  `TaskRepoImpl["method"]` 反推签名，避免与 impl 漂移。 */
export type TaskRepoImpl = ReturnType<typeof createTaskRepoImpl>;
