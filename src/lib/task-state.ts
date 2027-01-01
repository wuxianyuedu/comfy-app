/**
 * `task-state.ts` — 任务状态的终态判据（纯逻辑，客户端 / 服务端共用）
 * @module lib/task-state — 终态判据的模块路径
 *
 * 为什么需要收口：`SUCCEEDED / FAILED / CANCELLED` 这三个「终态」的判据
 * 此前散落在至少四处（执行器的收口守卫、SSE 流的关流条件、取消端点的
 * 跳过条件、画布加载时对账的展示分支），各写各的字面量。任何一处写漏，
 * 表现都是「已经结束的任务还在被当成在跑」——例如收口之后又被写入一次
 * 进度或状态，DB 行从终态被打回 RUNNING，`/api/tasks/[id]/stream` 的
 * 3s 轮询先看到终态关掉了流，之后再也翻不回来，卡片永远停在「生成中…」。
 *
 * 本模块只放判据，不做 IO，因此**端与服务端都能引**——它必须留在 `src/lib`
 * 根层（element `lib`）：`src/lib/core/**` 被划为 element `server`，视图层
 * 一旦 import 就会被 `eslint.config.js` 的 `boundaries` 拦下（组件需要这个
 * 判据来决定「终态帧怎么呈现」）。服务端 SQL 侧那份数组是它的派生值，
 * 见 `~/lib/core/repository-task` 的 `TERMINAL_STATES`。
 */

/** 任务的全部终态：到达其中任一状态后，结果不再改变。 */
/* SAFETY: 类型断言已复核 */
export const TERMINAL_TASK_STATUSES = ["SUCCEEDED", "FAILED", "TIMEOUT", "CANCELLED"] as const;

export type TerminalTaskStatus = (typeof TERMINAL_TASK_STATUSES)[number];

/** 该状态是否已终态。null / undefined（行还不存在）不算终态。 */
export function isTerminalTaskStatus(
  status: string | null | undefined,
): status is TerminalTaskStatus {
  return (
    status === "SUCCEEDED" || status === "FAILED" || status === "TIMEOUT" || status === "CANCELLED"
  );
}

/** 该状态是否「终态失败」（终态且非成功）：失败原因在这里才有意义。 */
export function isTerminalFailureTaskStatus(status: string | null | undefined): boolean {
  return status === "FAILED" || status === "TIMEOUT" || status === "CANCELLED";
}

/** 该状态是否「还在进行中」（尚未终态）。 */
export function isActiveTaskStatus(status: string | null | undefined): boolean {
  return !isTerminalTaskStatus(status);
}

/** 可单条重试的终态：服务端重试端点只认失败与超时，已取消不在此列。 */
export function isRetryableTaskStatus(status: string | null | undefined): boolean {
  return status === "FAILED" || status === "TIMEOUT";
}

/** 任务是否已重试成新任务（列表投影把原任务 params 里的标记归一成顶层 retriedTaskId）。 */
export function hasRetriedTask(retriedTaskId: string | null | undefined): boolean {
  return typeof retriedTaskId === "string" && retriedTaskId !== "";
}

/* ── SSE state 帧的 status 判据（#4606）────────────────────────────────
 * `/api/tasks/[id]/stream` 的 state 帧除了回放 DB 行状态（QUEUED / RUNNING /
 * SUCCEEDED / FAILED / CANCELLED），还有两个**只在帧上出现**的值：
 *   · `ERROR` —— 历史帧值（客户端历来按失败落定）；
 *   · `NOT_FOUND` —— 任务被删除 / id 从未存在时服务端发的终态帧（#4453）。
 * 「哪些 status 该让客户端落定」这份集合此前只写在客户端的落定分支里，
 * 服务端新增终态值时它不会跟着长 —— #4606 的漂移（NOT_FOUND 帧被客户端
 * 丢弃 → 误报「任务连接中断」）正是这么来的。发射侧（stream/route.ts）与
 * 消费侧（generation-client.ts）一律读本表，不再各写一份字面量。 */

/** state 帧上的「任务不存在或已被删除」终态值（#4453 引入）。 */
export const TASK_STREAM_STATUS_NOT_FOUND = "NOT_FOUND" as const;

/** SSE state 帧的 status 是否终态（客户端据此落定收口；服务端据此收流）。 */
export function isTerminalTaskStreamStatus(status: unknown): boolean {
  return (
    status === "SUCCEEDED" ||
    status === "FAILED" ||
    status === "TIMEOUT" ||
    status === "CANCELLED" ||
    status === "ERROR" ||
    status === TASK_STREAM_STATUS_NOT_FOUND
  );
}

/** SSE state 帧的 status 是否按「失败」落定（终态且非成功）。 */
export function isFailedTaskStreamStatus(status: unknown): boolean {
  return isTerminalTaskStreamStatus(status) && status !== "SUCCEEDED";
}

/**
 * 任务状态 → 中文标签的**唯一出处**。
 *
 * 为什么收到这里：同一张表在 studio 下已被抄了四份（`history-utils` 的
 * `STATUS_STYLE.label`、`VideoQueueModal`、`ProjectOutputs`、`film-studio-config`），
 * 每份的措辞与兜底各不相同 —— 于是「同一个状态在两个界面叫法不同」在代码上是
 * 合法状态，只有用户会撞见。新界面不再抄第五份，一律读本出口。
 *
 * 本模块只放判据与这张表、不做 IO，客户端与服务端都能引（理由见文件头）。
 */
/* SAFETY: 类型断言已复核 */
export const TASK_STATUS_LABELS = {
  QUEUED: "排队中",
  RUNNING: "生成中",
  SUCCEEDED: "已完成",
  FAILED: "失败",
  TIMEOUT: "超时",
  CANCELLED: "已取消",
} as const satisfies Record<string, string>;

/** 该字符串是否是本表认识的状态码（收窄用，与 `Object.keys` 同判据）。 */
function isKnownTaskStatus(status: string): status is keyof typeof TASK_STATUS_LABELS {
  return Object.hasOwn(TASK_STATUS_LABELS, status);
}

/** 读标签；未知状态原样回显（不静默转成「未知」把信息吞掉）。 */
export function taskStatusLabel(status: string | null | undefined): string {
  if (status === null || status === undefined || status === "") {
    return "未知";
  }
  return isKnownTaskStatus(status) ? TASK_STATUS_LABELS[status] : status;
}
