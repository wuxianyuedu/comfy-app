/**
 * `executor-cli-stream-events.ts` — comfy-cli stdout 事件分发。
 *
 * 从 `executor-cli-stream.ts` 拆出的按事件类型处理器与分发表：保持原事件语义，
 * 只为控制单文件行数与各处理器圈复杂度。
 */
import { classTypeForNode, nodeLabel } from "./graph-node-class";
import { isRecord } from "~/lib/is-record";
import { clampText } from "~/lib/text-clamp";
import { trace } from "./trace";
import type { JsonRecord } from "./raw-overrides";

/** 面板日志的注入点（同 TraceFn：默认用 runner-state 的 log，测试传收集器）。
 *  之所以经参数注入：`runner-state` 静态 import `core/repository` → DB，会让
 *  本模块无法脱离 `.env` / 数据库单测——而本项的判据正是「能不能在测试里直接
 *  调它」。 */
export type LogFn = (
  taskId: string,
  level: "info" | "warn" | "error" | "progress" | "success",
  msg: string,
) => void;

/** 单次 trace 落盘的注入点（测试可换成数组收集）。 */
export type TraceFn = (kind: string, taskId: string, msg: string, data?: unknown) => void;

export type EnvelopeParserDeps = {
  /** 收到 envelope 事件时收口（ok = envelope.ok；env = 原文）。 */
  finish: (ok: boolean, env: unknown) => void;
  /** 面板日志。 */
  log: LogFn;
  /** 进度百分比（已从 completed/total 换算）；`node` 是事件自带的当前节点信息。
   *
   *  两类事件的形状不一样，是实测出来的（真出图那一轮，见 ADR §24）：
   *   · `executing` **自带** `class_type` 与 `title` —— 直接用它，那是 ComfyUI 展开
   *     子图之后的权威值；
   *   · `progress` 只有 `node` / `completed` / `total`，**不带**类名 ⇒ 只能靠
   *     `deps.patched`（提交那一刻真正交出去的图）认，走的是与 WS 帧同一个出口
   *     `classTypeForNode`（两种图形状都认，含 `76:69` 这种子图链 id）。
   *  认不出时 `classType` / `label` 都不带，id 与步数照旧透出 —— 进度帧不许因为
   *  认不出类名就被丢掉。
   *
   *  这里顺带更正一句旧口径：3-C（§13-3C）与 4-B2（§14 D1）都写着「comfy-cli 那条
   *  事件源拿不到 class_type」，实测只对 `progress` 成立；`executing` 是带的，而
   *  `progress` 也不是拿不到，只是当年没人去查那张就在手上的图。 */
  onProgress: (
    percent: number,
    node?: {
      classType?: string;
      id: string;
      label?: string;
      max: number;
      value: number;
    },
  ) => void;
  /** 记下 prompt_id（写库 + 建立 prompt→task 索引由调用方做）。 */
  onPromptId: (promptId: string) => void;
  /** 已应用 overrides / 剔除 UI 节点的最终工作流（校验错误定位用）。 */
  patched?: Record<string, unknown>;
  /** 完整原始行（不截断）收集：供前端「查看完整输出」入口。默认不收集
   *  （测试不传），生产由 executor-cli 注入 runner-state 的 appendRawCli。 */
  rawCli?: (taskId: string, line: string) => void;
  taskId: string;
  /** 可注入的 trace（默认全局 trace）。 */
  trace?: TraceFn;
};

/**
 * 「面向节点的日志行」里那一段 `[id] 中文名（ClassType）` 的唯一算法。
 *
 * 三个事件都用它（`executing` / `execution_success` / `execution_cached`），因为它们
 * 在面板里是同一格内容，只是动词不同 —— 各写一遍迟早给出不一致的名字。
 * 类名优先取**事件自带**的那一格（实测 `executing` / `execution_cached` 都带
 * `class_type`，而且是 ComfyUI 展开子图后的权威值）；没有才退回按图认
 * （`deps.patched`，与 `progress` 帧同一条路，见 ADR §24）。
 */
function nodeTag(evt: JsonRecord, patched: Record<string, unknown> | undefined): string {
  const dataNode: unknown = isRecord(evt["data"]) ? evt["data"]["node"] : undefined;
  const rawNode = evt["node"] ?? dataNode ?? "?";
  const node = typeof rawNode === "string" ? rawNode : "?";
  const fromEvent =
    typeof evt["class_type"] === "string" && evt["class_type"] ? evt["class_type"] : undefined;
  const classType =
    fromEvent ?? (node && node !== "?" ? classTypeForNode(patched, node) : undefined);
  return classType === undefined
    ? ` [${node}]`
    : ` [${node}] ${nodeLabel(classType)}（${classType}）`;
}

export type ParserState = { cachedNodes: number; nodeCountTotal: number | undefined };

export type DispatchContext = {
  deps: EnvelopeParserDeps;
  log: LogFn;
  state: ParserState;
  taskId: string;
};

function handleStateEvent(evt: JsonRecord, ctx: DispatchContext): void {
  if (evt["type"] === "execution_cached") {
    /* 缓存跳过的节点：给一行按节点的现场，但**不写 progressNode** —— 那一格在
     * 4-B2 的契约里是「当前节点 + 步数」，而缓存轮没有「当前」（这一格瞬时就是
     * 终点，写进去等于让状态栏显示一个早已跑完的节点）。宁缺不假。 */
    ctx.state.cachedNodes++;
    ctx.log(ctx.taskId, "info", `≡ comfy-cli 节点${nodeTag(evt, ctx.deps.patched)} 命中缓存，跳过`);
    return;
  }
  if (typeof evt["node_count"] === "number") {
    ctx.state.nodeCountTotal = evt["node_count"];
  }
}

function handleQueuedEvent(evt: JsonRecord, ctx: DispatchContext): void {
  const promptId = evt["prompt_id"];
  if (typeof promptId !== "string" || !promptId) {
    return;
  }
  ctx.deps.onPromptId(promptId);
  /* ComfyUI 侧对账标识：应用不再随提交下发 `--client-id`
   * （1.26.0 起它与 `--wait` 互斥），cli 自己生成的 id 由这个事件回报——
   * 用户拿它与 ComfyUI 侧队列 / 历史与服务端日志对上本次提交。 */
  const cid = typeof evt["client_id"] === "string" && evt["client_id"] ? evt["client_id"] : null;
  // 与 API 路径的「✓ 已接收…等待 executing」措辞对齐，两条提交路径
  // 在日志面板里是同一套词汇。
  ctx.log(
    ctx.taskId,
    "info",
    `✓ comfy-cli 已提交（prompt_id: ${promptId}${cid ? `，ComfyUI 侧 client_id: ${cid}` : ""}），等待节点执行…`,
  );
}

function handleEnvelopeEvent(evt: JsonRecord, ctx: DispatchContext): void {
  /* 整轮命中 ComfyUI 执行缓存时，`executing` / `progress` 一条都不会来（实测
   * 序列：converted / prompt_preview / queued / execution_cached×N / executed /
   * output / envelope）—— 于是整轮约 30s 里界面像「什么都没发生」，只有收口那
   * 一下。按节点的现场已由下方 `execution_cached` 分支逐行给出，
   * 这里补一句总体定性，让人不必自己数那 N 行。
   * 只在「一个节点都没真跑」时给这句：混合轮里有 executing，那时缺的不是定性
   * 而是进度，写「全部命中缓存」就是假话。 */
  const { cachedNodes, nodeCountTotal } = ctx.state;
  if (cachedNodes > 0 && nodeCountTotal !== undefined && cachedNodes === nodeCountTotal) {
    ctx.log(
      ctx.taskId,
      "info",
      `≡ 本轮 ${cachedNodes} 个节点全部命中 ComfyUI 执行缓存（未重算，因此没有按节点进度）`,
    );
  }
  ctx.deps.finish(Boolean(evt["ok"]), evt);
}

function handleErrorEvent(evt: JsonRecord, ctx: DispatchContext): void {
  /* 显式 error 事件（非 envelope）：完整落盘，否则只剩「未收到
   * envelope」这类结论，看不到 CLI 自己的原因。 */
  const writeTrace = ctx.deps.trace ?? trace;
  writeTrace("cli", ctx.taskId, "error 事件", { event: evt, promptId: null });
  const message = typeof evt["message"] === "string" ? `：${evt["message"]}` : "";
  ctx.log(ctx.taskId, "warn", `[comfy-cli] error 事件${message}`);
}

function handlePartialExecutionEvent(evt: JsonRecord, ctx: DispatchContext): void {
  /* comfy-cli v1.24.0 的部分执行回执（本应用带 `--output-node-ids` 时才会
   * 出现）：`partial_execution` 是「按目标节点统计」的提示；`…_ignored` 是
   * 服务端**忽略了目标、跑了全图**的警告（计费与耗时都会按全图走，必须
   * 让用户看见）。原始事件行已在面板（[comfy-cli 原始]），这里给一句定性。 */
  const message = evt["message"];
  const detail =
    typeof message === "string" && message
      ? message
      : clampText(JSON.stringify(evt["data"] ?? evt), { maxLength: 200, marker: "…" });
  if (evt["type"] === "partial_execution") {
    ctx.log(ctx.taskId, "info", `部分执行回执：${detail}`);
  } else {
    ctx.log(ctx.taskId, "warn", `⚠ 部分执行目标被服务端忽略（实际按全图执行）：${detail}`);
  }
}

function handleProgressEvent(evt: JsonRecord, ctx: DispatchContext): void {
  const completed = evt["completed"];
  const total = evt["total"];
  if (typeof completed !== "number" || typeof total !== "number" || total <= 0) {
    return;
  }
  // 3-C D1：SSE 单源化后进度必须落库，node 一并透出给调用方写 progressNode
  const nodeId = typeof evt["node"] === "string" ? evt["node"] : undefined;
  /* 类名靠提交那一刻的图认（`deps.patched`），与 WS 帧同一个出口 ——
   * raw 任务的进度历史上就是从这条路上来的，所以状态栏「当前节点」那一格
   * 能不能显示类名，取决于这里。 */
  const classType =
    nodeId !== undefined && nodeId !== "" ? classTypeForNode(ctx.deps.patched, nodeId) : undefined;
  ctx.deps.onProgress(
    Math.round((completed / total) * 100),
    nodeId !== undefined && nodeId !== ""
      ? {
          id: nodeId,
          value: completed,
          max: total,
          ...(classType === undefined ? {} : { classType, label: nodeLabel(classType) }),
        }
      : undefined,
  );
}

function handleExecutingEvent(evt: JsonRecord, ctx: DispatchContext): void {
  // 原样转发 CLI 事件，给到「按节点」的可见性。
  const who = nodeTag(evt, ctx.deps.patched);
  const message =
    evt["type"] === "execution_success"
      ? `✓ comfy-cli 节点${who} 执行完成`
      : `▶ comfy-cli 节点${who} 开始执行`;
  ctx.log(ctx.taskId, "info", message);
}

const EVENT_HANDLERS = new Map<string, (evt: JsonRecord, ctx: DispatchContext) => void>([
  ["queued", handleQueuedEvent],
  ["converted", handleStateEvent],
  ["envelope", handleEnvelopeEvent],
  ["error", handleErrorEvent],
  ["partial_execution", handlePartialExecutionEvent],
  ["partial_execution_targets_ignored", handlePartialExecutionEvent],
  ["progress", handleProgressEvent],
  ["execution_cached", handleStateEvent],
  ["executing", handleExecutingEvent],
  ["execution_success", handleExecutingEvent],
]);

export function dispatchCliEvent(evt: JsonRecord, ctx: DispatchContext): void {
  const type = evt["type"];
  if (typeof type === "string") {
    EVENT_HANDLERS.get(type)?.(evt, ctx);
  }
}
