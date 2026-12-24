"use client";

// ── 工坊生成客户端：本地 ComfyUI 链路（API 中继见 generation-api-client）──
// 本模块**只跑在浏览器**：EventSource / fetch 都取自浏览器，工作流库与工坊
// 的视图层组件是它唯一的消费者。首行标 `"use client"` 是把这个事实写死 ——
// 既让打包器把 node 侧排除在外，也让「日志唯一通道」那条门禁
// （tests/single-logger-channel.test.ts）能按文件分清哪一份带 console。
// The 镜头生图 / 视频生成 stages run on one of two channels:
//   • local —— tRPC 的 generate mutation → ComfyUI 任务，经 SSE 观察
//    （与 studio 画布同一条链路：generate.generate + tasks 事件流）
//   • api   —— /api/workshop-api/generate 中继（baseUrl / apiKey 留在服务端，
//     五花八门的上游形状由 api-channel-shared 归一）—— 客户端在
//     generation-api-client.ts（#3949 需求 8 拆分），本文件尾部原样再导出。
// 这是 ShotStudio / VideoStudio / WorkshopPipeline 共用的客户端助手。
// 每份网络载荷都用 unknown 守卫收窄（不做类型断言）。
//
// 本文件是入口：任务读写 / 封装载荷 / SSE 观察三块按职责拆在
// generation-client-task / -workflow-input / -stream 三份里（文件长度硬闸），
// 这里的出口面与拆之前一字不差，调用点 import 路径零改动。

/* 工作流 / 风格卡清单拉取（含 WorkshopWorkflowOption 等）拆到 generation-client-workflows.ts
 *（#6602 的文件规模收缩），这里原样再导出，既有调用点 import 不改。 */
export {
  fetchWorkshopStyles,
  fetchWorkshopWorkflows,
  type WorkshopWorkflowCategory,
  type WorkshopWorkflowOption,
  type WorkshopWorkflowSource,
} from "./generation-client-workflows";
export type { GenerateInput } from "./generation-client-task";
export {
  LOCAL_TASK_TIMEOUT_MS,
  WORKSHOP_BATCH_CONCURRENCY,
  cancelLocalTask,
  fetchTaskSnapshot,
  startLocalGenerate,
  type TaskSnapshot,
  withGenerationAttribution,
} from "./generation-client-task";
export {
  buildLibraryWorkflowInput,
  type LibraryWorkflowBuildResult,
} from "./generation-client-workflow-input";
export {
  observeTaskUntilSettled,
  watchTask,
  type TaskProgressNode,
  type TaskWatchHandlers,
} from "./generation-client-stream";
/* TaskLogEntry 的定义随解析层走（task-log-progress.ts，ISSUE #4854 的模块循环
 * 破环）：本模块是它的消费方之一，再导出让队列 / 日志时间线 / 测试面板等
 * 既有调用点不必改 import。 */
export type { TaskLogEntry } from "./task-log-progress";

// ── API 中继通道的客户端（#3949 需求 8 拆分）──────────────────────────
// 本文件只留 local（ComfyUI）链路；API 中继的客户端拆到
// generation-api-client.ts（§12.6 文件行数上限的同一刀法）。这里原样再导出，
// 既有导入方（测试页 / 工坊各视图）的导入路径不变。
export {
  REMOTE_REFERENCE_LIMIT,
  apiGenerateImage,
  apiPollVideo,
  apiPreviewRequest,
  apiSubmitVideo,
  fetchApiChannels,
  pollVideoUntilDone,
  prepareLocalInputImage,
  prepareShotReferences,
  remoteReferenceSelection,
  remoteReferenceUrls,
  type ApiVideoSubmitResult,
  type RelayDebugSink,
  type RemoteReferenceSelection,
} from "./generation-api-client";
