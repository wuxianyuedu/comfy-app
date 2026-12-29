/**
 * 工坊 MCP 媒体执行器接口（纯类型）。
 *
 * MCP 的媒体阶段（生图/生视频/成片）不在 MCP 进程里直投外部通道，而是把活
 * 交给应用内同一执行栈：会话/剧本/角色/分镜仍走纯 Node 编排，这里只定义
 * 「提交/查询/取消」的契约。传输层由入口注入（应用内路由直调服务端函数，
 * stdio 经 HTTP 调运行中的应用）。
 */
import type { SizeSpec } from "~/lib/media/size-presets";
import type { RunStartInput } from "~/lib/production/run-control";
import type { ProductionRun, RunAction } from "~/lib/production/run-types";
import type { PromptDialect, PromptDialectSource } from "~/lib/workshop/prompt-dialect";
import type { WorkflowCatalogKind } from "~/lib/workflow/workflow-catalog";
import type { WorkshopQueueStatus } from "~/server/workshop/queue";

/** 回包里说明本次模型提示词用了哪种方言（ISSUE 7622）。 */
export type PromptDialectReport = {
  promptDialect: PromptDialect;
  promptDialectReason: string;
  promptDialectSource: PromptDialectSource;
};

export type RenderShotImageInput = {
  characterId?: string | undefined;
  force?: boolean | undefined;
  negative?: string | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  referenceImages?: Array<string> | undefined;
  referenceRoles?: Array<string> | undefined;
  seed?: number | undefined;
  sessionId: string;
  shotId?: string | undefined;
  size?: SizeSpec | undefined;
  /** 走应用侧的工作流出图时使用；缺省由实现自行决定。 */
  workflowId?: string | undefined;
};
export type RenderShotImageResult = {
  error?: string;
  imageUrl?: string;
  promptDialect?: PromptDialect;
  promptDialectReason?: string;
  promptDialectSource?: PromptDialectSource;
  /** 本次实际使用的 seed（应用执行器缺省随机；原样传回可复现）。 */
  seed?: number;
  status: "failed" | "submitted" | "succeeded";
  taskId?: string;
  /** 入队时未生效的参数提示（工作流没有对应端口，沿用默认值）。 */
  warnings?: Array<string>;
};

export type RenderShotVideoInput = {
  channel?: "api" | "comfyui" | undefined;
  /** 尾帧接力：来源镜头 id；本镜首帧优先取其尾帧。 */
  continuityFromShotId?: string | undefined;
  /** 片段时长（秒）。 */
  duration?: number | undefined;
  force?: boolean | undefined;
  fps?: number | undefined;
  frames?: number | undefined;
  negative?: string | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  /** 随机种子。 */
  seed?: number | undefined;
  sessionId: string;
  shotId: string;
  /** 视频画幅（视频场景尺寸表）。 */
  size?: SizeSpec | undefined;
  useFirstFrame?: boolean | undefined;
  /** 口型通道开关（缺省由会话/镜头决定）。 */
  useLipSync?: boolean | undefined;
};

export type RenderShotVideoResult = {
  error?: string;
  /** 未生效参数的逐项说明（与 warnings 并存；字段名 -> 原因）。 */
  paramsNote?: Record<string, string>;
  /** 推荐的轮询入口：视频任务句柄是成片 id，优先用 workshop_poll_video 等结果并回写 clipUrl。 */
  pollWith?: "workshop_poll_video";
  promptDialect?: PromptDialect;
  promptDialectReason?: string;
  promptDialectSource?: PromptDialectSource;
  status: "failed" | "submitted" | "succeeded";
  taskId?: string;
  videoUrl?: string;
  /** 入队时未生效的参数提示（工作流没有对应端口，沿用默认值）。 */
  warnings?: Array<string>;
};

export type ComposeMissingShot = {
  order: number;
  reason: string;
  shotId: string;
};

export type ComposeAudioInput = {
  /** false 关闭 BGM；对象覆写音量 / 闪避；缺省沿用会话级 BGM 设置。 */
  bgm?:
    | boolean
    | {
        ducking?: boolean | undefined;
        volume?: number | undefined;
      }
    | undefined;
  /** true / false（缺省 true）：是否混入逐镜对白轨。 */
  dialogue?: boolean | undefined;
  /** 混音后是否加 loudnorm 响度归一化（默认 false）。 */
  loudnorm?: boolean | undefined;
};

export type ComposeAudit = {
  blackSeconds: number;
  frozenLongest: number;
  silentSeconds: number;
};

export type ComposeInput = {
  audio?: ComposeAudioInput | undefined;
  /** 编码档：master 母版（缺省）/ review 审片。 */
  encodeProfile?: "master" | "review" | undefined;
  /** 成片帧率（1–120 的整数）；缺省沿用应用成片默认值。 */
  fps?: number | undefined;
  /** 显式开启 minterpolate 运动插帧；缺省按输出帧率做帧保持。 */
  interpolate?: boolean | undefined;
  render?: boolean | undefined;
  /** 成片分辨率：1k/2k/4k，或别名 720p/1080p/1440p/2160p/4K；缺省 16:9 1080p。 */
  resolution?: string | undefined;
  sessionId: string;
  /** 缺镜时是否严格拒绝合成；默认 true（缺镜不产出 mp4 并列出镜号）。 */
  strict?: boolean | undefined;
  title?: string | undefined;
};

export type ComposeResult = {
  audit?: ComposeAudit | null;
  error?: string;
  filmId?: string;
  missingShots?: Array<ComposeMissingShot>;
  outputPath?: string;
  planPath?: string;
  renderNote?: string;
  status: "failed" | "succeeded";
};

export type MediaTaskStatus = {
  audit?: ComposeAudit | null | undefined;
  error?: string | undefined;
  /** 预计还要多久完成（秒）；估算值，完成 / 失败后缺省。 */
  etaSeconds?: number | undefined;
  filmId?: string | undefined;
  imageUrl?: string | undefined;
  missingShots?: Array<ComposeMissingShot> | undefined;
  /** 建议的下次查询间隔（秒）。 */
  nextPollSeconds?: number | undefined;
  /** 建议的继续轮询入口。 */
  pollWith?: "workshop_poll_task" | "workshop_poll_video" | undefined;
  /** 0–100 的粗粒度进度；拿不到时缺省（执行器不强造数字）。 */
  progress?: number | undefined;
  /** 队列排位（前面还有几条任务；运行中为 0）。 */
  queuePosition?: number | undefined;
  status: "failed" | "pending" | "running" | "succeeded";
  taskId: string;
  videoUrl?: string | undefined;
};

export type GetQueueInput = {
  projectId?: string | null | undefined;
  sessionId?: string | undefined;
};

export type WorkshopVoiceOption = {
  id: string;
  name: string;
  /** 暴露该音色选项的 TTS 工作流 id 列表。 */
  workflowIds: Array<string>;
};

export type WorkshopVoiceCatalog = {
  bgmTracks: Array<string>;
  ttsWorkflows: Array<{ id: string; name: string; taskType: string }>;
  /** 从 TTS 工作流对外 IO 的枚举项里汇总出的可选音色目录（可为空）。 */
  voiceCatalog: Array<WorkshopVoiceOption>;
};

export type WorkshopWorkflowCatalogItem = {
  defaultMode: string | null;
  id: string;
  /** 主模型名（优先模型标签，缺省从工作流图里识别主模型文件名）。 */
  model: string | null;
  models: Array<string>;
  modes: Array<string>;
  name: string;
  /** 参考口数：生效模式契约的参考图槽位数，受工作流级上限约束。 */
  referenceSlots: number;
  taskType: string;
  typeCategory: string;
  typeLabel: string;
};

export type ListWorkflowsInput = {
  kind: WorkflowCatalogKind;
  sessionId?: string | undefined;
};

export type WorkshopWorkflowCatalog = {
  kind: WorkflowCatalogKind;
  workflows: Array<WorkshopWorkflowCatalogItem>;
};

export type ListSkillsInput = {
  category?: string | undefined;
  q?: string | undefined;
};

export type WorkshopSkillCatalogItem = {
  category: string;
  description: string;
  name: string;
  recommendedModel: string | null;
  slug: string;
  tags: Array<string>;
};

export type WorkshopSkillCatalog = {
  skills: Array<WorkshopSkillCatalogItem>;
};

export type SynthesizeShotAudioInput = {
  sessionId: string;
  shotId: string;
  speed?: number | undefined;
  text?: string | undefined;
  ttsWorkflowId?: string | undefined;
  voiceId?: string | undefined;
  /** 本次工具调用最多等多久（秒）；到点未完成回 pending，后台继续写回。 */
  waitSeconds?: number | undefined;
};

export type SynthesizeShotAudioResult = {
  audioUrl?: string;
  error?: string;
  shotId: string;
  status: "failed" | "pending" | "succeeded";
  taskId?: string;
};

export type UploadShotAudioInput = {
  dataUrl?: string | undefined;
  fileName?: string | undefined;
  path?: string | undefined;
  sessionId: string;
  shotId: string;
};

export type UploadShotAudioResult = {
  audioUrl?: string;
  error?: string;
  shotId: string;
  status: "failed" | "succeeded";
};

/** 提交即回句柄的统一回包：提交那一刻就 resolve，
 *  结果与进度走 `getTaskStatus` / MCP 的 `workshop_poll_task` 查询。 */
export type SubmitTaskResult = {
  error?: string;
  /** 成片合成提交预检发现的结构缺镜清单（同步失败时回传，不建任务）。 */
  missingShots?: Array<ComposeMissingShot>;
  promptDialect?: PromptDialect;
  promptDialectReason?: string;
  promptDialectSource?: PromptDialectSource;
  /** 生图提交时实际使用的 seed（缺省随机；原样传回可复现）。 */
  seed?: number;
  status: "failed" | "submitted";
  taskId?: string;
  /** 入队时未生效的参数提示（工作流没有对应端口，沿用默认值）。 */
  warnings?: Array<string>;
};

export type StartRunInput = RunStartInput & {
  sessionId: string;
};

export type ListSeriesInput = { sessionId?: string | undefined };

export type CreateSeriesInput = {
  description?: string | undefined;
  sessionId?: string | undefined;
  styleSlug?: string | undefined;
  title: string;
};

export type ListEpisodesInput = {
  seasonId?: string | undefined;
  seriesId?: string | undefined;
  sessionId?: string | undefined;
};

export type CreateEpisodeInput = {
  episodeNumber?: number | undefined;
  seasonId?: string | undefined;
  seriesId?: string | undefined;
  sessionId?: string | undefined;
  synopsis?: string | undefined;
  title: string;
};

export type ListSeriesAssetsInput = {
  kind?: "style" | "scene" | "shot" | undefined;
  seriesId: string;
};

export type CreateSeriesAssetInput = {
  alias?: string | undefined;
  data?: Record<string, unknown> | undefined;
  kind: "style" | "scene" | "shot";
  name: string;
  seriesId: string;
};

export type LinkSeriesAssetInput = {
  assetId: string;
  episodeId?: string | undefined;
  sessionId?: string | undefined;
};

export type PromoteCharacterToSeriesInput = {
  characterId?: string | undefined;
  sessionId: string;
};

export type ListAssetsInput = {
  category?: string | undefined;
  mediaType?: "all" | "audio" | "document" | "image" | "video" | undefined;
  projectId?: string | undefined;
  q?: string | undefined;
  scope?: "all" | "project" | "public" | undefined;
  sessionId?: string | undefined;
  skip?: number | undefined;
  subdirPrefix?: string | undefined;
  take?: number | undefined;
};

export type AddToAssetLibraryInput = {
  category?:
    | "character"
    | "document"
    | "effect"
    | "music"
    | "reference"
    | "scene"
    | "storyboard"
    | "style"
    | undefined;
  projectId?: string | undefined;
  scope?: "public" | "project" | undefined;
  sessionId: string;
  shotId: string;
  subdir?: string | undefined;
};

export type StartRunResult = {
  action: RunAction;
  engineKick: "kicked" | "unavailable";
  projectId: string;
  run: ProductionRun;
  wrote: boolean;
};

export type ReviewShotInput = {
  sessionId: string;
  shotId: string;
};

export type ReviewCharacterInput = {
  characterId: string;
  sessionId: string;
};

export type ReviewScriptInput = {
  sessionId: string;
};

export type ReviseScriptInput = {
  sessionId: string;
};

export type ListScriptRevisionsInput = {
  sessionId: string;
};

export type RestoreScriptRevisionInput = {
  revisionId: string;
  sessionId: string;
};

export type AutoselectShotInput = {
  sessionId: string;
  shotId: string;
  taskIds: Array<string>;
};

export type RegenerateShotInput = {
  mode: "gacha" | "reprompt";
  newPrompt?: string | undefined;
  sessionId: string;
  shotId: string;
};

export type WorkshopMediaExecutor = {
  /** 把已生成的镜头图复制进资产库（FR-AL-02）。 */
  addToAssetLibrary?(input: AddToAssetLibraryInput): Promise<unknown>;
  /** 对同一镜头多候选任务优选赢家。 */
  autoselectShot(input: AutoselectShotInput): Promise<unknown>;
  cancelTask(taskId: string): Promise<{ cancelled: boolean; error?: string }>;
  compose(input: ComposeInput): Promise<ComposeResult>;
  /** 新建一集（缺省 seasonId 时按 seriesId 取首季 / 建首季）。 */
  createEpisode?(input: CreateEpisodeInput): Promise<unknown>;
  /** 新建系列。 */
  createSeries?(input: CreateSeriesInput): Promise<unknown>;
  /** 在系列资产库登记风格 / 场景 / 镜头资产。 */
  createSeriesAsset?(input: CreateSeriesAssetInput): Promise<unknown>;
  /** 共享 GPU 队列读数：当前排队 / 运行中的任务与预计等待。 */
  getQueue?(input?: GetQueueInput): Promise<WorkshopQueueStatus>;
  getTaskStatus(taskId: string): Promise<MediaTaskStatus>;
  getVideoStatus(input: {
    sessionId: string;
    shotId: string;
  }): Promise<MediaTaskStatus & { pending?: boolean | undefined; url?: string | undefined }>;
  /** 把系列资产挂到集（也支持用会话所在项目反查集）。 */
  linkSeriesAsset?(input: LinkSeriesAssetInput): Promise<unknown>;
  /** 列出当前用户的资产库（与界面资产库同一张表）。 */
  listAssets?(input?: ListAssetsInput): Promise<unknown>;
  /** 列出可挂载的集（按 seriesId / seasonId 过滤）。 */
  listEpisodes?(input?: ListEpisodesInput): Promise<unknown>;
  /** 列出绑定项目的剧本历史版本。 */
  listScriptRevisions?(input: ListScriptRevisionsInput): Promise<unknown>;
  /** 列出当前用户的系列。 */
  listSeries?(input?: ListSeriesInput): Promise<unknown>;
  /** 列出某系列的跨集资产。 */
  listSeriesAssets?(input: ListSeriesAssetsInput): Promise<unknown>;
  /** 列出可选的风格 / 技能 slug 目录。 */
  listSkills?(input?: ListSkillsInput): Promise<WorkshopSkillCatalog>;
  /** 可用音频面：匹配 TTS 的工作流、音色目录与 BGM 库文件。 */
  listVoices?(input: { sessionId: string }): Promise<WorkshopVoiceCatalog>;
  /** 列出某类可用工作流（图 / 视频 / TTS / 口型）。 */
  listWorkflows?(input: ListWorkflowsInput): Promise<WorkshopWorkflowCatalog>;
  /** 把工坊会话里的角色卡提升 / 注入系列角色库。 */
  promoteCharacterToSeries?(input: PromoteCharacterToSeriesInput): Promise<unknown>;
  /** 评审不合格后重出单镜（gacha / reprompt）。 */
  regenerateShot(input: RegenerateShotInput): Promise<unknown>;
  renderShotImage(input: RenderShotImageInput): Promise<RenderShotImageResult>;
  renderShotVideo(input: RenderShotVideoInput): Promise<RenderShotVideoResult>;
  /** 回退到指定剧本历史版本（旧评审与人工裁决作废；当前版本先留档可撤销）。 */
  restoreScriptRevision?(input: RestoreScriptRevisionInput): Promise<unknown>;
  /** 文本评审一张角色卡（写回 character.review）。 */
  reviewCharacter(input: ReviewCharacterInput): Promise<unknown>;
  /** 评审整份剧本（写回 scriptReview）。 */
  reviewScript(input: ReviewScriptInput): Promise<unknown>;
  /** 文本评审一个分镜镜头（写回 shot.review）。 */
  reviewShot(input: ReviewShotInput): Promise<unknown>;
  /** 视觉评审一个分镜镜头的生图（写回 shot.imageReview）。 */
  reviewShotImageReview(input: ReviewShotInput): Promise<unknown>;
  /** 按上一轮剧本评审意见定向改写剧本。 */
  reviseScript(input: ReviseScriptInput): Promise<unknown>;
  /** 启动 / 重启绑定项目的自主执行 run（应用内执行器会拉起推进引擎）。 */
  startRun(input: StartRunInput): Promise<StartRunResult>;
  /** 提交即回：成片合成（render=true 含应用成片管线）挂到后台跑，
   *  立刻返回 taskId；结果经 `getTaskStatus` 查询。 */
  submitCompose(input: ComposeInput): Promise<SubmitTaskResult>;
  /** 提交即回：把生图任务挂进应用任务系统后立刻返回 taskId，
   *  不在本次调用里等出图。产物与进度经 `getTaskStatus` 查询；会话态回写由
   *  执行器在任务完成后自行补（对 MCP 客户端透明）。 */
  submitShotImage(input: RenderShotImageInput): Promise<SubmitTaskResult>;
  /** 逐镜对白 TTS：提交工作流任务并回写 shot.audioUrl。 */
  synthesizeShotAudio?(input: SynthesizeShotAudioInput): Promise<SynthesizeShotAudioResult>;
  /** 解除集与系列资产的关联。 */
  unlinkSeriesAsset?(input: LinkSeriesAssetInput): Promise<unknown>;
  /** 上传 / 导入逐镜音频：落产物根并回写 shot.audioUrl。 */
  uploadShotAudio?(input: UploadShotAudioInput): Promise<UploadShotAudioResult>;
};
