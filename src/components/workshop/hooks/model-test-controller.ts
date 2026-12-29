/** 「测试模型能力」逻辑层对外控制器类型（从 use-model-test 拆出，控制文件体积棘轮）。 */
import type { ApiCallDebugRow } from "~/lib/workshop/api-channel-shared";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { TaskLogEntry, WorkshopWorkflowOption } from "~/lib/workshop/generation-client";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import type { ModelTestRetryPayload } from "~/components/studio/history/history-detail-derive";
import type { SizeSource } from "~/lib/workflow/workflow-size-source";
import type { ModelTestRun } from "../model-test-runs";
import type { ModelTestResult, ModelTestUsage } from "../model-test-result";
import type {
  ChatParameters,
  ModelTestCatalogErrors,
  ModelTestInputMode,
  ModelTestInputRow,
  ModelTestKind,
  ModelTestValues,
  ModeTab,
  TestCandidate,
} from "../model-test-config";
import type { ChatParameterPreset } from "./use-model-test-chat-presets";
import type { ModelTestSession } from "./use-model-test-generate";
import type { JsonApplyResult } from "./use-model-test-json";
import type { ModelTestWorkflowTarget } from "./use-workflow-locate";

export type ModelTestController = ModelTestWorkflowTarget & {
  /** 选中模型的适配器草稿（workshopAdaptersGet 的解析结果）。 */
  adapters: Array<RemoteModeAdapter>;
  /** 追加若干张参考图（读成 data URL 后落组；上限 8 张）。 */
  addReferenceImages: (files: Array<File>) => Promise<void>;
  applyChatPreset: (id: string) => void;
  /** 解析并应用一段 JSON（ISSUE #4769 / #5710）：合法 → 写回并返回值；只丢
   *  一部分 → 返回被忽略键与候选值、不写回，确认后以 allowPartial 再调。 */
  applyJsonValues: (json: string, options?: { allowPartial?: boolean }) => JsonApplyResult;
  /** 应用历史页「重试」的带参预填（#4841）：按任务模式切模式页签，能对上
   *  候选时预选同款工作流；契约口值进预填层。 */
  applyReprintPrefill: (payload: ModelTestRetryPayload) => void;
  /** 取消当前格（用途 + 模式 + 模型）的生成（#3949 需求 5 / #4080 评论 12）：
   *  中断等待与轮询，界面落「已取消生成」。 */
  cancelGenerate: (key?: string) => void;
  /** 下拉选项值 → 显示名：工作流候选只显示挂载的模型标签，同名候选由树来源目录消歧。 */
  candidateLabels: Record<string, string>;
  /** 当前格的候选模型（按当前模式收窄：远端只列配了该模式适配器的；
   *  工作流候选按 modes 声明判支持）。 */
  candidates: Array<TestCandidate>;
  /** 候选三份来源（配置 / 工作流 / 契约）的失败读数（#5709）：全 null = 都成功。
   *  非 null 时视图显示部分失败提示 + 重试，不把失败读成「还没有模型」。 */
  catalogErrors: ModelTestCatalogErrors;
  /** 候选取数的重试在途（按钮显示「重试中…」）。 */
  catalogRetrying: boolean;
  chatParameters: ChatParameters;
  chatPresets: Array<ChatParameterPreset>;
  clearRuns: (scope?: "all" | "current", currentSessionKey?: string) => void;
  /** 当前模式契约声明的尺寸来源（模式级默认）；没声明 / 契约未取到 = null。
   *  测试页据此把尺寸区改成只读展示来源图的像素。 */
  contractSizeSource: SizeSource | null;
  deleteChatPreset: (id: string) => void;
  /** 最近一次生成的失败文案（空 = 没失败）。 */
  error: string | null;
  /** 发起一次真实生成。`valuesOverride`（ISSUE #4769）：JSON 输入模式解析出的
   *  表单值在同一次点击里直接进生成，不吃旧闭包。 */
  generate: (
    key?: string,
    valuesOverride?: ModelTestValues,
    referenceImagesOverride?: Array<string>,
    chatParametersOverride?: ChatParameters,
  ) => Promise<void>;
  /** 当前格是否在生成中。 */
  generating: boolean;
  /** 左栏「生成中」标记的读数（ISSUE #4838）：**全部格**聚合的生成中索引 ——
   *  用途页签 / 模式列表的计数与模型下拉的徽标都读它，不只当前格。 */
  generatingByKind: Record<ModelTestKind, number>;
  /** 键 = `${kind}::${mode}`，值 = 该模式下生成中的模型数。 */
  generatingByMode: Record<string, number>;
  /** 正在生成的模型取值集合（模型名或 `wf::<id>`）。 */
  generatingModels: ReadonlySet<string>;
  /** 当前格生成发起的时刻（ms；null = 不在生成中）：请求详情的已过时间按它走秒。 */
  generatingSince: number | null;
  /** 当前输入方式：统一输入 / JSON 粘贴 / 工作流原生 IO。 */
  inputMode: ModelTestInputMode;
  /** 统一输入行清单（ISSUE #3778：来自当前模式契约，带必备标记与承接状态）。 */
  inputRows: Array<ModelTestInputRow>;
  /** 当前格的 JSON 输入文本（按会话格持久化）。 */
  jsonText: string;
  /** 当前用途（图片 / 视频 / 对话页签）。 */
  kind: ModelTestKind;
  /** 按用途过滤（未按模式收窄）的候选数：区分「这个用途没模型」与
   *  「这个模式没模型」两种空态用。 */
  kindCandidateCount: number;
  /** 适配器查询 / 候选读取的加载态。 */
  loading: boolean;
  /** 当前生效的模式码（左栏页签选中项；"" = 尚未落到任何模式）。 */
  mode: string;
  /** 左栏「所有模式」页签：当前用途的全部生成类模式 + 各自配了适配器的候选数。 */
  modeTabs: Array<ModeTab>;
  /** 原生 IO 表单的 seed 四态覆盖（ioKey → 模式）。 */
  nativeSeedModes: Record<string, string>;
  /** 原生 IO 表单值（ioKey → 值）；仅本地工作流候选使用。 */
  nativeValues: Record<string, unknown>;
  /** 当前格反馈位（如「已交给系统浏览器打开」）：下一次动作或重置时清除。 */
  notice: { kind: "ok" | "err"; text: string } | null;
  /** 外链动作忙碌位（打开中禁用按钮）。 */
  openBusy: boolean;
  /** 用系统默认浏览器打开产物原链（ISSUE #3791）—— 桌面壳内 target=_blank
   *  外链会被壳的 shell ACL 拦下，统一走服务端 openExternal（免重编壳）。 */
  openResultInBrowser: (url: string) => Promise<void>;
  patchChatParameter: <K extends keyof ChatParameters>(key: K, value: ChatParameters[K]) => void;
  /** 局部更新表单值（文本 / 档位）。 */
  patchValue: (type: keyof ModelTestValues, value: string) => void;
  /** 批量更新表单值（尺寸下拉一次写回四个键）。 */
  patchValues: (patch: Partial<ModelTestValues>) => void;
  /** 提示词随机按钮（ISSUE #3742）：从常用样本里随机填一条。 */
  randomizePrompt: () => void;
  /** 参考图组（#3949 需求 6/7）：契约口 reference-image 的多张取值（data URL）。 */
  referenceImages: Array<string>;
  /** 移除第 `index` 张参考图。 */
  removeReferenceImage: (index: number) => void;
  /** 历史页「重试」折好的预填载荷（#4841）：非 null 时统一输入表单显示的是
   *  它叠在默认档上的值，界面上亮出「预填自哪条任务」的提示；用户在任意输入
   *  上动手（改值 / 随机 / 贴 JSON / 选文件）后整份退场，恢复普通测试。 */
  reprintPrefill: ModelTestRetryPayload | null;
  /** 当前格的请求行：本地提交 + 实际请求（#3949 需求 8 / #3995 / 评论 13：
   *  生成后保留，仅徽标翻转）。 */
  requestRows: Array<ApiCallDebugRow>;
  resetChatParameters: () => void;
  /** 当前格的响应读数（真实调用回来了什么）：与「请求」分区显示
   *  （#4080 评论 13）。 */
  responseRows: Array<ApiCallDebugRow>;
  /** 运行记录「按此参数重跑」：恢复用途 / 模式 / 模型 / 参数与参考图到表单并提示确认，不发起生成。 */
  restoreRun: (run: ModelTestRun) => void;
  /** 最近一次成功产物（当前格）。 */
  result: ModelTestResult;
  /** 重新取候选三份来源（#5709）：失败 / 部分失败后的重试入口。
   *  保留当前用途、模式与选中模型，不重置表单。 */
  retryCatalog: () => void;
  /** 重取选中工作流的详情（原生 IO 读取失败时的重试入口）。 */
  retryWorkflowDetail: () => void;
  /** 当前格最近运行记录（最多 30 条），用于摘要与参数对比。 */
  runs: Array<ModelTestRun>;
  saveChatPreset: (name: string) => void;
  /** 当前选中的候选（模型 / 工作流），用于展示来源与能力。 */
  selectedCandidate: TestCandidate | null;
  selectedModel: string;
  /** 选中的工作流候选（#4080 评论 4）；null = 选中的是远端 / Ollama 模型或未选。 */
  selectedWorkflow: WorkshopWorkflowOption | null;
  selectModel: (name: string) => void;
  /** 当前会话格键（用途 + 模式 + 模型）：用于切格重置视图侧临时状态。 */
  sessionKey: string;
  /** 全部格（用途 + 模式 + 模型）的运行状态，并排对比视图按 sessionKey 取。 */
  sessions: Record<string, ModelTestSession>;
  /** 图片输入行选完文件后由视图调用：读成 data URL 存进表单值。 */
  setInputFromFile: (type: "first-frame" | "image", file: File) => Promise<void>;
  setInputMode: (mode: ModelTestInputMode) => void;
  setJsonText: (value: string) => void;
  /** 切换用途页签（候选 / 选中 / 表单随之重置）。 */
  setKind: (kind: ModelTestKind) => void;
  setMode: (mode: string) => void;
  setNativeSeedMode: (ioKey: string, seedMode: string) => void;
  setNativeValues: (next: Record<string, unknown>) => void;
  /** 往当前格反馈位写一条错误读数（拖拽上传等输入侧错误与生成失败同一条
   *  通道，#4975）。 */
  showNotice: (text: string) => void;
  /** 运行记录持久化提示（写入失败 / 体积淘汰 / 恢复时大图已省略）；null = 一切正常。 */
  storageNotice: string | null;
  /** 当前格本地工作流任务 id（入队后登记；null = 没有可看大屏的任务）。 */
  taskId: string | null;
  /** 当前格的执行日志（SSE log 帧，#4080 评论 8）。 */
  taskLogs: Array<TaskLogEntry>;
  /** 最近一次对话测试的 Token / 延迟读数（上游未给时 null）。 */
  usage: ModelTestUsage | null;
  values: ModelTestValues;
  /** 运行记录「查看该次运行」（#6576）：把该次运行的参数 / 参考图 / 产物 / 日志与请求响应载入界面，不发起新生成。 */
  viewRun: (run: ModelTestRun) => void;
  /** 选中工作流候选的详情读取失败文案；未失败 / 非工作流为 null。 */
  workflowDetailError: string | null;
  workflowDetailLoading: boolean;
  /** 选中工作流候选的富化 workflowIO（原生 IO 表单的唯一数据源）；未选 / 未到为 null。 */
  workflowIO: WorkflowIOMap | null;
  /** 当前格本地工作流任务的进度（SSE state 帧；仅工作流候选生成中非空）。
   *  value/max 是采样步数（ComfyUI progress 帧），进度面板拿它算速度与剩余。 */
  workflowProgress: { label?: string; max?: number; pct: number; value?: number } | null;
};
