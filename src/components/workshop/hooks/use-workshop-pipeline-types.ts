"use client";

// #6444 拆件：工坊管线的**控制器形状与抽取会话类型**（纯类型叶子）。
// `WorkshopPipelineController` 被主 hook 与抽取 hook 共同引用，住叶子避免成环；
// 本文件不含任何运行时代码。

import type React from "react";
import type { ApiChannelsView } from "~/lib/workshop/api-channel-shared";
import type { Character, ProjectMeta, Scene, Shot, StyleRef } from "~/lib/workshop/types";
import type { DraftElementIssue } from "~/lib/workshop/draft-integrity";
import type { ExtractLogEntry } from "~/lib/workshop/extraction-log";
import type { ShotProgressMap } from "./use-workshop-generation";
import type { PortraitSession, PortraitSessionActions } from "./use-character-portrait";
import type { WorkshopModelSelection, WorkshopModelSelections } from "~/lib/workshop/draft-store";
import type {
  HealthRow,
  MissingItem,
  StageRatios,
  StageViewContext,
  Tab,
} from "~/components/workshop/stage-config";

export type ExtractSession = {
  busy: boolean;
  /** 模型下拉完整选项值（tool | local::<model> | remote::<model>） */
  channelValue: string;
  error: string;
  /** 结构化执行日志（输入/输出/结果/错误），跑完仍保留展示 */
  log: Array<ExtractLogEntry>;
  /** 模型通道的实时流式提取过程（token 累积） */
  progress: string;
  /** 成功 / 结果提示文案 */
  status: string;
};

/** 提取会话更新动作：patch 更新普通字段，appendLog / resetLog 维护日志。
 *  阶段组件卸载期间后台 async 仍可调用（controller 常驻），故能跨页签续传。 */
export type ExtractSessionActions = {
  /** 追加一条结构化执行日志 */
  appendLog: (entry: ExtractLogEntry) => void;
  /** 向实时 process 追加一段文本（流式 token 累积用） */
  appendProgress: (text: string) => void;
  /** 合并更新普通字段（通道 / busy / status / progress / error） */
  patch: (
    p:
      | Partial<Pick<ExtractSession, "channelValue" | "busy" | "status" | "progress" | "error">>
      | ((
          prev: ExtractSession,
        ) => Partial<
          Pick<ExtractSession, "channelValue" | "busy" | "status" | "progress" | "error">
        >),
  ) => void;
  /** 以给定数组整体替换执行日志（新一次提取重置时用） */
  setLog: (entries: Array<ExtractLogEntry>) => void;
};

export type WorkshopPipelineController = {
  /* ── 所在项目（Phase 2：并入统一 proj_*，工坊不再自建多项目） ── */
  activeProjectId: string;
  /** 另一个检出更新了服务端内容时的显式采纳 / 忽略出口（ISSUE #5251）。 */
  adoptServerProduction: () => void;
  apiChannels: ApiChannelsView | null;
  /** 取消一个进行中的本机任务（生图 / 视频通用）：调 task.cancel 后由观察
   *  循环收到 CANCELLED 终态收尾。API 直连任务没有本机任务 id，取消不了。 */
  cancelShotTask: (shot: Shot, target: "image" | "video") => Promise<void>;
  // ── 提取会话（角色卡 / 分镜）：busy / progress / 日志 收归 controller ──
  characterExtract: ExtractSession;
  characterExtractActions: ExtractSessionActions;
  /** 角色定妆照：生成 / 导入的进度与日志（跨页签常驻） */
  characterPortrait: PortraitSession;
  characterPortraitActions: PortraitSessionActions;
  characters: Array<Character>;
  clipDoneCount: number;
  closeScriptEditor: () => void;
  dismissNotice: () => void;
  dismissServerChanged: () => void;
  /** 当前项目归属集的目标时长（秒）；未归入集或未设置时为 null。 */
  episodeTargetDurationSec: number | null;

  // ── 动作
  generateShot: (shot: Shot) => Promise<void>;
  // ── 交互态
  generating: boolean;
  /** 切到「成片」视图页签（广播 `workspace:navigate`，与 `openModelAdapters`
   *  同一条通道）：阶段⑥导出合成清单后，把用户送到真出 MP4 的成片工坊。
   *  成片工坊已能从活跃项目读镜头并一键成片（`createFromProject`），这条出口
   *  就是让阶段⑥不再「导个清单就当做完」（ISSUE #2476）。 */
  goToFilm: () => void;
  handleApiChannelsSaved: (channels: ApiChannelsView) => void;
  /** 六段的健康度快照（唯一一份进度账；「还差几段」由它派生）。 */
  health: Array<HealthRow>;
  imageDoneCount: number;
  /** 草稿里形状不认识但已原样保留的元素（台账 F13″）：视图据此标「需要修复」。 */
  integrity: Array<DraftElementIssue>;
  isScriptEditorOpen: boolean;
  markRendered: () => void;
  // ── 数据
  meta: ProjectMeta;
  missing: Array<MissingItem>;
  /** 各生成入口按「测试模型」级联选中的模型（#4834）。 */
  modelSelections: WorkshopModelSelections;
  /** 需要引起用户注意的失败/阻断文案（替代 alert，由视图决定怎么渲染）。 */
  notice: string | null;
  /** 「API 直连未配置 → 去配置」这类就近提示的出口：**切到全局的模型适配视图页签**
   *  （广播 `workspace:navigate`，与工坊右栏「在资源库中打开」同一条通道）。
   *  此前它是 `openApiSettings` + 一个 `apiSettingsOpen` 布尔 + 工坊内部一层弹窗 ——
   *  同一件事现在只有页签那一个落点。 */
  openModelAdapters: () => void;
  openScriptEditor: () => void;
  prereq: { go: Tab; text: string } | null;
  progressPct: number;
  rendered: boolean;
  saveScriptEditor: () => void;
  scenes: Array<Scene>;
  scriptMarkdown: string;
  /** 服务端被别的检出更新过 —— 视图据此显示常驻提示（ISSUE #5251）。 */
  serverChanged: boolean;
  /** 本机 ↔ 服务端草稿的可读差异（ISSUE #5530），采纳前给用户看。 */
  serverChangedSummary: Array<string>;

  setCharacters: React.Dispatch<React.SetStateAction<Array<Character>>>;
  setMeta: React.Dispatch<React.SetStateAction<ProjectMeta>>;
  /** 某个生成入口的模型选择（#4834：统一为测试模型级联的取值空间）。 */
  setModelSelection: (key: keyof WorkshopModelSelections, next: WorkshopModelSelection) => void;
  setScenes: React.Dispatch<React.SetStateAction<Array<Scene>>>;

  setScriptMarkdown: (value: string) => void;
  setShots: React.Dispatch<React.SetStateAction<Array<Shot>>>;
  setTab: (tab: Tab) => void;
  shotProgress: ShotProgressMap;
  shots: Array<Shot>;

  /** 写一条用户可见的提示（错误 / 门禁 / 未生效警告）：stage 组件内部的
   *  降级路径（如文件导入失败）经它上屏，不在视图里自建第二条提示通道。 */
  showNotice: (message: string) => void;
  stageDesc: string;
  stageIndex: number;
  stageRatios: StageRatios;
  stageTitle: string;
  storyboardExtract: ExtractSession;
  storyboardExtractActions: ExtractSessionActions;
  styles: Array<StyleRef>;
  // ── 阶段
  tab: Tab;
  /** 视频入口选定的本地工作流 id（从模型选择派生，空串 = 未选本地工作流）。
   *  兼容读数：Agent 一键成片等旧消费方仍认工作流 id。 */
  videoWorkflowId: string;
  viewContext: StageViewContext;
  /** 镜头生图入口选定的本地工作流 id（从模型选择派生，空串 = 未选本地工作流）。
   *  兼容读数：旧消费方仍认工作流 id。 */
  workflowId: string;
};
