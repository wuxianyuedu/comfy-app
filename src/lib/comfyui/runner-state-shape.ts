// comfyui 执行层的**纯状态容器**：RunnerState 类型族 + 不含 IO 的初始化工厂。
//
// 从 `runner-state.ts` 拆出，为 P3「把执行编排迁出 Next 进程」铺路：宿主注入侧
// （DB 句柄 / 日志通道 / ComfyUI base / 时钟）之前，先把「状态长什么样、初值是
// 什么」这份契约与「谁去落库、谁去打日志」解耦。本模块刻意保持两条约束：
//   · **不带 `import "server-only"`** —— 它只描述形状；未来的纯 Node executor host
//     也要能 import 它，一旦加上就把 §18.4 三选一里第三类（纯 Node 宿主）的口子
//     关死了；
//   · **不 import 任何 Node 内建值** —— `ws` 一律 `import type` 引入。
//     扫描器 `scripts/gates/scan/lib-node-only-scan.mjs`（规范 §18.4）的 `parseImports`
//     对 `type` 前缀的 clause 是**跳过**的，因此本模块既不会落进 `unguarded`
//     （没声明却引 Node 内建），也不会被 `clientReachable` 抓到（浏览器图引
//     Node-only 会整页 500）。这是「拆层不影响 import-graph 判定」的关键。
//
// 单例（`globalThis.comfyRunner_vN`，加字段必须升版号）与 IO（`persistLogs` /
// `logger` / `taskRepository`）都留在 `runner-state.ts`。

import type WebSocket from "ws";

import type { ReferenceLoaderPreset } from "~/lib/workshop/reference-loader-preset";

export type RawWorkflowOverride = {
  name: string;
  nodeId: string;
  value?: unknown;
};

export type Job = {
  /** 参考图装载计划（#4376）：键 `${nodeId}::${入口名}` → 预设定义。派发侧按
   *  id 从预设库回查后放进 Job；id 对不上已删预设的端点不进这张表（执行期回落
   *  裸 LoadImage）。 */
  loaderPlan?: Record<string, ReferenceLoaderPreset>;

  /** 部分执行目标（调试用，comfy-cli v1.24.0 `--output-node-ids`）：只跑这些
   *  输出节点及其依赖子图。缺省 = 整图执行，与旧行为逐字一致。取值已经过
   *  `sanitizeOutputNodeIds` 清洗（非空字符串、去重、封顶）。 */
  outputNodeIds?: Array<string>;

  /** 执行前注入到原始 JSON 里的画布 `workflowInputs`。 */
  overrides?: Array<RawWorkflowOverride> | undefined;

  /** API 格式的图，走 `executeViaComfyCli` 的**非 RAW 那条分支**
   *  （`executor-cli.ts` 里 `applyApiOverrides(prompt, overrides)` → 收拾图 → 直接提交）。
   *  今天的两条提交入口都只带 `rawJson`，所以这一格在当前链路上是空的 —— 但它是那条
   *  分支的**入参**，不是没主的字段：删它等于把 API 提交形态一起删掉。
   *
   *  ISSUE #1202 原文写的正解是「两个读者改读 `executedWorkflow`，然后删掉
   *  `promptByTask` 与 `Job.prompt`」—— 前半句照做了，后半句**没有照做**：真正没有写方
   *  的只有 `promptByTask`（它原来只在已删的 `enqueue()` 里被 `job.prompt` 填过一次），
   *  而 `Job.prompt` 有活消费者。留着它，等哪天真要删 API 分支时再一起删。 */
  prompt?: Record<string, unknown>;

  /** 原始 UI 格式的 JSON（含子图 wrapper）—— 走 comfy-cli 执行。 */
  rawJson?: unknown;

  taskId: string;

  /** 按工作流独立超时的毫秒数（ISSUE #5378）：入队时解析后随任务行走，
   *  CLI / 看门狗 / 首帧等候都按它派生；缺省回退全局 10min。 */
  timeoutMs?: number;

  /** 工作流名（入队方从模板行带上）：执行日志要能独立说出「这次跑的是哪个
   *  工作流」—— 面板标题是客户端拼的，日志行才是可导出/回放的自包含现场。 */
  workflowName?: string;
};

export type LogEntry = {
  level: "info" | "progress" | "warn" | "error" | "success";

  msg: string;

  /** 每任务单调递增的行号（`runner-state.log()` 写入时分配，重跑清场也不回退）：
   *  增量落库（`taskLog` 表）按它判「哪些行还没落」，SSE 轮询按它做增量游标。
   *  旧路径（`task.logs` 列里的历史行）没有这个字段，读侧按缺省 0 处理。 */
  seq?: number;

  /** 发日志时捕获的调用方位置（"文件:行"）：让调试面板能显示每行日志
   *  来自哪条代码路径。跳过捕获时为空。它作为条目的一部分一并落盘，
   *  因此 SSE 重放也带着它（实现见 log() 与 callerLoc()）。
   *  不捕获时这里为空字符串。 */
  src?: string;

  t: number; // epoch ms
};

/* 曾经这里有一个 `TaskEvent` 联合（progress / done / error / log / state 五种），
 * 供进程内 EventEmitter 投递、SSE 路由再转成 `data:` 帧。它随 P3 §5 ADR §14 D1
 * 退役：SSE 自 §13-3C 起只读 DB 行，跨宿主也没有共享的 EventEmitter 可言，
 * 对外的事件形状因此只剩 `/api/tasks/[id]/stream` 那一种（客户端解析在
 * `src/lib/workshop/generation-client.ts`）。 */

export type RunnerState = {
  /** 「本任务正在被用户取消（本进程已/将要杀它的 comfy-cli）」标记。
   *  取消路径必须**在杀进程之前**挂上：被杀的 comfy-cli 退出码非 0 且不再有
   *  envelope，进程退出收口无法凭退出码区分「真崩溃」与「被取消杀掉」——没有
   *  这个标记，收口会抢先按异常退出把行写成 FAILED，取消自己的 CANCELLED 反而
   *  输掉终态 CAS，用户看到「点了取消却显示失败」（ISSUE #4800）。挂标记的
   *  责任在 cancelTask（结束即摘，含各提前返回路径）；读方是 executor-cli 的
   *  close 处理器与看门狗。 */
  cancelling: Set<string>;

  connecting: boolean;

  /** 本次执行实际提交给 ComfyUI 的工作流 JSON。RAW 载荷存 patched（liblib
   *  subgraph 格式，未展开，含画布覆盖）；API 载荷存 execution-graph 收拾后的图。
   *  任务完成后落盘到 generated/.../workflow.json，便于工作流模板后续改动
   *  时仍能完整复现本次生成结果（种子已存 manifest.seed + TaskImage.seed）。
   *
   *  第二个用途（ISSUE #1202 收口时登记）：WS 的 `executing` / `progress` 帧只带节点
   *  id，日志那行「▶ 节点 [3] 采样器（KSampler）」与落库的 `progressNode.classType`
   *  都靠这一份认类名 —— 必须是**提交那一刻的图**才与帧里的 id 对得上（画布原件会被
   *  覆盖注入与剔除改动）。两种形状怎么认见 `graph-node-class.ts`。 */
  executedWorkflow: Map<string, unknown>;

  /** 「终态已落库」标记（与 `settled` 的「终态已认领」区分）。
   *  同一个 taskId 可能被多条收口路径尝试写终态：正常 executor 路径、
   *  看门狗超时、reaper 孤儿回收。`settled` 只保证「谁先认领」，但认领失败
   *  的一方若直接调用 `finalizeFailure`（不走 claim）仍会二次写库，把先写入
   *  的失败原因覆盖掉——用户就会在「执行日志」（经 SSE 拿到的第一份原因）与
   *  「应用日志 / DB」（被后写入覆盖的第二份原因）看到互相矛盾的结果。
   *  这里给「DB 终态写入」单独加一把一次性锁：首个写入者落库，其余直接跳过，
   *  保证两处永远显示同一个失败原因。 */
  finalized: Set<string>;

  lastLogPct: Map<string, number>;

  /** 按节点记录完成情况。ComfyUI 发 `executing` 且 `data.node !== null` 时，
   *  把（节点 id, classType）记在这里；下一条 `executing` 的 node 为 null
   *  到达时，用记录下来的值打出「✔ 节点 X (classType) 完成」。
   *  这样日志面板给用户的是按节点的时间线，而不只是「开始了」的标记。
   *  仅 API 格式路径需要这一对日志；comfy-cli 路径自己会打（见 executor-ws）。 */
  lastNodeByTask: Map<string, { classType: string; node: string; t: number }>;

  /** taskId → 这一轮的日志缓冲。落库按 seq **增量追加**进 `taskLog` 表（#4605），
   *  收口时再把这份视图整包写一次 `task.logs` 列；进程内活着的轮次都攒在这里，
   *  由 `LOGS_MAX_TASKS` 的 LRU 收干。 */
  logs: Map<string, Array<LogEntry>>;

  /** 本进程已领取、尚未收口的任务（P3 §5 ADR §14 D1 的第二刀：取代原来的
   *  内存队列 `queue` 与计数器 `active`）。
   *  它是「这一行归本进程在飞」的唯一内存足迹，三处都读它：并发槽位判据
   *  （`MAX_CONCURRENCY`）、reaper 的进程内认领检查、取消时的归还。
   *  为什么是 Set 而不是计数：计数答不了「这一条是不是我的」，而孤儿判决要的
   *  正是后者（旧实现靠 `queue.some(...)` 回答，队列没了就得另找依据）。 */
  /** 已写过「等待生图暂停闸解除」提示的 taskId（ISSUE #5143）。与 wsWaitLogged
   *  分开：恢复暂停时清这张表、WS 重连时清那张表，互不牵连。 */
  pauseWaitLogged: Map<string, true>;

  pendingDispatch: Set<string>;

  promptToTask: Map<string, string>;

  /** taskId → **本轮排队期**写下的行（等待原因那类）。领取会重开 `logs`（重跑不混
   *  上一轮的尾巴），这份登记让领取那一刻把本轮已经写过、且已经落库的行接回去，
   *  否则「⏳ 等待 ComfyUI WebSocket 连接就绪…」会被抹掉——回收器不再兜底判死排队
   *  行之后，那句是唯一说明「这条在等什么」的出口（ISSUE #1206）。
   *  由 `logWhileQueued` 写、`takeQueuedEntries` 取走即清。 */
  queuedEntries: Map<string, Array<LogEntry>>;

  /** comfy-cli 完整原始输出（按行、不截断）：供前端「查看完整输出」入口按需
   *  拉取。面板的 `[comfy-cli 原始]`/`stdout`/`stderr` 行出于防刷屏做了单行与
   *  行数截断（executor-cli-stream 的 MAX_*），但排障常要看被截掉的完整 JSON
   *  与完整 traceback，故这里单独以「不截断」方式留存，行数上限见
   *  RAW_CLI_MAX_LINES，任务数上限见 LOGS_MAX_TASKS。 */
  rawCli: Map<string, Array<string>>;

  reconnectAttempts: number;

  settled: Set<string>;

  /** 任务开始时间（epoch 毫秒），用于完成时打「总耗时 Xs」。
   *  在 enqueue() 里写入，在 complete() / fail() / cancelTask() 里清除。
   *  （缺失时说明任务来自上一次服务端生命周期。） */
  startedAt: Map<string, number>;

  /** 各任务的独立超时毫秒数（ISSUE #5378）：派发时写入，WS 看门狗按 taskId 读。 */
  taskTimeoutMs: Map<string, number>;

  timers: Map<string, NodeJS.Timeout>;

  ws: WebSocket | null;

  /** 当前使用的 WS 路径下标（连接失败时推进到下一条路径重试）。 */
  wsPathIndex: number;

  /** 已向排队任务写入过「等待 ComfyUI 连接/启动」提示的 taskId 集合（键=taskId）。
   *  防止领取循环每 2s 撞一次不就绪、对同一任务反复刷同一行。
   *  领到该行时不清除（它已经不排队了）；下一轮全新提交是新的 taskId。
   *  封顶 + 插入序淘汰（ISSUE #4351）：清空路径只有 WS open 一条，ComfyUI 长期
   *  不就绪时集合会随宕机期的新提示任务只增不减；写入侧经 `touchAndEvict`
   *  限住（上限见 executor-dispatch 的 `WS_WAIT_LOGGED_MAX`）。 */
  wsWaitLogged: Map<string, true>;
};

/** 建一份 RunnerState 的初始值。
 *
 *  本工厂**只**做纯数据初始化（`new Map` / `new Set` / 空数组 / 0 / false），
 *  零副作用、零 IO，因此搬动它不改变任何执行行为。
 *
 *  这里曾经还有一个 `emitter: EventEmitter` 字段（由宿主构造后传进来）：它是
 *  进程内事件通道的归属点，随 P3 §5 ADR §14 D1 一并退役——执行进度只经 DB 行
 *  对外（见 §13-3C 的 SSE 单源化），跨宿主不可能靠一个进程内的 EventEmitter。 */
export function createEmptyState(): RunnerState {
  return {
    ws: null,
    pendingDispatch: new Set(),
    connecting: false,
    promptToTask: new Map(),
    logs: new Map(),
    queuedEntries: new Map(),
    rawCli: new Map(),
    lastLogPct: new Map(),
    lastNodeByTask: new Map(),
    startedAt: new Map(),
    settled: new Set(),
    finalized: new Set(),
    cancelling: new Set(),
    timers: new Map(),
    taskTimeoutMs: new Map(),
    reconnectAttempts: 0,
    wsPathIndex: 0,
    executedWorkflow: new Map(),
    pauseWaitLogged: new Map(),
    wsWaitLogged: new Map(),
  };
}
