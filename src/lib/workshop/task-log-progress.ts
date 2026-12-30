/**
 * task-log-progress —— 从任务执行日志解析「分节点进度」的纯函数层。
 *
 * 日志里的 `[comfy-cli 原始]` 行是 comfy-cli 的原始 JSON 事件（minimax-h3-image
 * 实测：`progress` 事件按节点带 `completed`/`total`——文本生成节点逐 token
 * （total=8192）、KSampler 按步数；`executing` 事件带节点的 `title`/`class_type`；
 * `executed` / `execution_success` / `execution_cached` 表示节点收尾）。
 * 解析口径只有一份：`~/lib/log/log-cli-json` 的 `parseCliJsonLine`（前缀 + JSON.parse），
 * 这里不另写前缀正则。
 *
 * 纯函数、零 IO、无 React（lib 层边界见规范 18 §18.2）：输入日志行、输出快照，
 * 供测试模型页的进度可视化区（TaskProgressPanel）按渲染时机 memo 调用。
 * 时间维度（#4754）：事件时刻取日志行的 `t`（毫秒），据此给每阶段算
 * startedAt / endedAt / durationMs，并给整轮 firstAt / lastAt（「已运行」）。
 */

import { isPlainRecord } from "~/lib/is-record";
import { parseCliJsonLine } from "~/lib/log/log-cli-json";
import { toPct } from "~/lib/progress";

/** 一条执行步骤日志（对应项目画布 /api/tasks/:id/stream 的 `log` 帧），
 *  字段与后端 LogEntry 一致。工作流库就地运行也据此展示「执行日志」。
 *  定义住在这里（ISSUE #4854）：本模块解析的就是这些日志行，类型随行；
 *  `generation-client` 从这里再导出 —— 此前类型住在 generation-client、
 *  本模块反过来 import 它，会把 comfyui 执行链（executor-dispatch →
 *  zero-output-reason → 本模块 → generation-client ⇒ 服务端路由类型图 ⇒
 *  回到执行链）闭成 19 文件的模块循环（§12.7 硬闸）。 */
export type TaskLogEntry = {
  level: "info" | "progress" | "warn" | "error" | "success";
  msg: string;
  src?: string;
  t: number;
};

/** 一个节点的执行状态：running = 已开始（或已有进度帧）未收尾；done = 已完成 / 命中缓存。 */
export type TaskProgressStageStatus = "done" | "running";

export type TaskProgressStage = {
  /** 命中缓存跳过（execution_cached）的节点：没有进度语义，展示为「缓存跳过」。 */
  cached?: boolean;
  /** 节点的 class_type（如 `TextGenerateV2`），来自 executing 事件。 */
  classType?: string;
  /** 最新一帧 progress 的已完成数。 */
  completed?: number;
  /** 该阶段耗时（毫秒）：收尾时刻 − 开始时刻；running 阶段不给（调用方用 lastAt − startedAt 现算）。 */
  durationMs?: number | undefined;
  /** 收尾时刻（executed / execution_success / execution_cached 或顺序执行语义下的让位时刻）。 */
  endedAt?: number | undefined;
  /** ComfyUI 图内节点 id（如 `23:15`）。 */
  nodeId: string;
  /** 已完成/总量算出的百分比（`toPct` 口径；总量未知 = null = 不确定态）。 */
  pct: number | null;
  /** 开始时刻：首次 executing / 首帧 progress 的日志时刻。 */
  startedAt?: number;
  status: TaskProgressStageStatus;
  /** 节点显示名（如 `Generate Text`），来自 executing 事件的 title。 */
  title?: string;
  /** 最新一帧 progress 的总量。 */
  total?: number;
};

export type TaskProgressSnapshot = {
  /** 最后一个开始执行的节点（无 executing 事件时为 null）。 */
  currentNodeId: string | null;
  /** 最早一条已解析事件的时刻（毫秒；无 = null）——「已运行」的起点。 */
  firstAt: number | null;
  /** 最晚一条已解析事件的时刻（毫秒；无 = null）——运行中节点的「已运行」终点。 */
  lastAt: number | null;
  /** 按节点首次出现顺序排列的阶段快照。 */
  stages: Array<TaskProgressStage>;
};

/** 事件对象里节点 id 的取值位置：顶层 `node`，部分事件嵌在 `data.node`。 */
function nodeIdOf(evt: Record<string, unknown>): string | null {
  const direct: unknown = evt["node"];
  if (typeof direct === "string" && direct !== "") {
    return direct;
  }
  const data: unknown = evt["data"];
  if (isPlainRecord(data)) {
    const nested: unknown = data["node"];
    if (typeof nested === "string" && nested !== "") {
      return nested;
    }
  }
  return null;
}

/** 解析一条日志；不是「comfy-cli 原始 JSON 事件」时返回 null。 */
function parseEvent(msg: string): Record<string, unknown> | null {
  const parsed = parseCliJsonLine(msg);
  if (parsed?.tag !== "原始") {
    return null;
  }
  const value: unknown = parsed.value;
  return isPlainRecord(value) ? value : null;
}

/** 在时刻 `at` 收尾一个阶段：顺序执行让位、executed / execution_success / execution_cached 共用。 */
function finishStage(stage: TaskProgressStage, at: number): TaskProgressStage {
  return {
    ...stage,
    status: "done",
    endedAt: at,
    durationMs: Math.max(0, at - (stage.startedAt ?? at)),
  };
}

/**
 * 把任务日志归并成分节点进度快照。
 *
 * 归并规则（同节点后到的事件覆盖先到的）：
 * - `executing`：ComfyUI 对单个 prompt 是**顺序执行**——新节点开始即意味着
 *   此前开跑过的节点都已收尾，所以先把其它仍标 running 的阶段按「此刻收尾」
 *   改成 done（多数加载器节点只有 executing、没有 executed 事件，不这样会把
 *   它们永远挂在「进行中」），再登记当前节点（title、class_type）并标 running；
 * - `progress`：更新该节点最新 completed/total 与百分比；
 * - `executed` / `execution_success`：按此刻收尾标 done；
 * - `execution_cached`：缓存跳过的节点也登记（cached 标记、按此刻收尾）——
 *   否则命中缓存的轮次里这些步骤在进度区不可见（#4757）。
 * 节点顺序 = 在日志里首次出现的顺序（与 ComfyUI 图的执行顺序一致）。
 * 时间取日志行的 `t`：首尾事件差 = 整轮已运行；阶段首尾差 = 该节点耗时。
 */
function applyExecutingEvent(
  byNode: Map<string, TaskProgressStage>,
  nodeId: string,
  evt: Record<string, unknown>,
  at: number,
): void {
  for (const [id, stage] of byNode) {
    if (id !== nodeId && stage.status === "running") {
      byNode.set(id, finishStage(stage, at));
    }
  }
  const stage = byNode.get(nodeId) ?? { nodeId, pct: null, status: "running" as const };
  const title: unknown = evt["title"];
  const classType: unknown = evt["class_type"];
  byNode.set(nodeId, {
    ...stage,
    status: "running",
    startedAt: stage.startedAt ?? at,
    endedAt: undefined,
    durationMs: undefined,
    ...(typeof title === "string" && title !== "" ? { title } : {}),
    ...(typeof classType === "string" && classType !== "" ? { classType } : {}),
  });
}

function applyProgressEvent(
  byNode: Map<string, TaskProgressStage>,
  nodeId: string,
  evt: Record<string, unknown>,
  at: number,
): void {
  const completed: unknown = evt["completed"];
  const total: unknown = evt["total"];
  if (typeof completed !== "number" || typeof total !== "number" || total <= 0) {
    return;
  }
  const stage = byNode.get(nodeId) ?? { nodeId, pct: null, status: "running" as const };
  byNode.set(nodeId, {
    ...stage,
    status: stage.status === "done" ? "done" : "running",
    startedAt: stage.startedAt ?? at,
    completed,
    total,
    pct: toPct(completed, total),
  });
}

function applyCachedEvent(
  byNode: Map<string, TaskProgressStage>,
  nodeId: string,
  evt: Record<string, unknown>,
  at: number,
): void {
  /* 缓存跳过的节点也要登记：此前只给已存在的阶段标 done，纯缓存
   * 节点（只有 cached 事件）根本进不了快照，进度区就看不到这些步骤。 */
  const stage = byNode.get(nodeId) ?? {
    nodeId,
    pct: null,
    status: "done" as const,
    startedAt: at,
  };
  const title: unknown = evt["title"];
  const classType: unknown = evt["class_type"];
  byNode.set(nodeId, {
    ...finishStage(stage, at),
    cached: true,
    ...(typeof title === "string" && title !== "" ? { title } : {}),
    ...(typeof classType === "string" && classType !== "" ? { classType } : {}),
  });
}

function applyExecutedEvent(
  byNode: Map<string, TaskProgressStage>,
  nodeId: string,
  at: number,
): void {
  const stage = byNode.get(nodeId);
  if (stage !== undefined) {
    byNode.set(nodeId, finishStage(stage, at));
  }
}

function applyLogEvent(
  byNode: Map<string, TaskProgressStage>,
  evt: Record<string, unknown>,
  nodeId: string | null,
  at: number,
): string | null {
  const type: unknown = evt["type"];
  if (nodeId === null) {
    return null;
  }
  if (type === "executing") {
    applyExecutingEvent(byNode, nodeId, evt, at);
    return nodeId;
  }
  if (type === "progress") {
    applyProgressEvent(byNode, nodeId, evt, at);
    return null;
  }
  if (type === "execution_cached") {
    applyCachedEvent(byNode, nodeId, evt, at);
    return null;
  }
  if (type === "executed" || type === "execution_success") {
    applyExecutedEvent(byNode, nodeId, at);
  }
  return null;
}

export function parseTaskLogProgress(logs: ReadonlyArray<TaskLogEntry>): TaskProgressSnapshot {
  const byNode = new Map<string, TaskProgressStage>();
  let currentNodeId: string | null = null;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  for (const entry of logs) {
    const evt = parseEvent(entry.msg);
    if (evt === null) {
      continue;
    }
    const at = entry.t;
    if (Number.isFinite(at)) {
      firstAt = firstAt === null ? at : Math.min(firstAt, at);
      lastAt = lastAt === null ? at : Math.max(lastAt, at);
    }
    const nodeId = nodeIdOf(evt);
    const nextCurrent = applyLogEvent(byNode, evt, nodeId, at);
    if (nextCurrent !== null) {
      currentNodeId = nextCurrent;
    }
  }
  return { currentNodeId, firstAt, lastAt, stages: [...byNode.values()] };
}
