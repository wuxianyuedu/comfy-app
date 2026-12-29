/**
 * `film-types.ts` — 影片编排的**输入契约**（从 `orchestrator.ts` 拆出）。
 *
 * 为什么单独一份：三张契约被「剧本→分镜」「建片」「起跑」三块同时引用，
 * 留在任何一块里都会让另外两块反向依赖它。本文件是叶子：只有类型，零运行期 import。
 */

import type { SelectionLog, SelectionSource } from "~/lib/production/selection-log";
import type { LipSyncMode } from "~/lib/film/lip-sync";
import type { RelayMode } from "~/lib/workshop/storyboard-continuity";

import type { VoiceBinding } from "./voice-track";

export type FilmShotInput = {
  /** 跨镜五锚（ISSUE #5304）：随镜头落 params，合成前逐字核对相邻镜的一致性。 */
  anchors?: unknown;
  /** 逐镜配音产物地址（ISSUE #5213）：落 params.audioPath，成片合成混入对白轨。 */
  audioUrl?: string | undefined;
  /** 出场角色 id（工坊 Shot.characterIds）：落 params.characterIds，供连续性核对读取。 */
  characterIds?: Array<string> | undefined;
  /** 尾帧接力来源镜 id：接力链上的镜头合成时强制硬切。 */
  continuityFromShotId?: string | undefined;
  /** 机位覆盖（ISSUE #5297）：基础动作片段地址 + 机位预设。 */
  coverageFrom?: string | undefined;
  coveragePreset?: string | undefined;
  /** 角色台词（工坊 Shot.dialogue）：字幕与后续配音的唯一源，落 params.dialogue。 */
  dialogue?: string | undefined;
  /** 镜头时长（秒，工坊 Shot.duration）；缺省按 frames / fps 折算。 */
  duration?: number | undefined;
  /** 工坊阶段④定稿的镜头图（ISSUE #5141）：进 params.firstFrame，视频首帧不再另合成。 */
  firstFrame?: string | undefined;
  heading?: string | undefined;
  /** 逐镜口型开关（auto / on / off）；缺省 auto = 有对白且配了口型工作流才走口型。 */
  lipSync?: LipSyncMode | undefined;
  negative?: string | undefined;
  order: number;
  prompt: string;
  /** 镜头自带参考图与职责（工坊阶段④定稿）：随 params 进成片首帧与视频参考图槽。 */
  referenceImages?: Array<string> | undefined;
  referenceRoles?: unknown;
  /** 镜头所属场景 id（稳定首帧种子与跨镜一致性派生用）；缺省按 sceneHeading 回落。 */
  sceneId?: string | undefined;
  /** 生成选段（ISSUE #5299）：随镜头落 params，合成按第一段裁剪。 */
  segments?: unknown;
  /** 工作流选型决策日志（ISSUE #5278）：随 params 落库，复盘时回答「用了什么/花了多少」。 */
  selection?: SelectionLog | undefined;
  /** 关联的统一镜头 id（Phase 5 逐镜回写用）；自由建片（剧本自解析）时无来源，留空。 */
  shotId?: string | undefined;
  /** 与下一镜的转场（cut / dissolve / fade）；缺省硬切。 */
  transition?: string | undefined;
  /** 已归一的逐镜声音绑定（ISSUE #5213）：随 params 落库，供 TTS 与换集复用。 */
  voice?: VoiceBinding | undefined;
};

export type CreateFilmInput = {
  bgmFadeIn?: number | undefined;
  bgmFadeOut?: number | undefined;
  bgmLoop?: boolean | undefined;
  bgmName?: string | null | undefined;
  bgmVolume?: number | undefined;
  fps?: number | undefined;
  framesPerShot?: number | undefined;
  /** 文生视频镜头合成首帧用的**图类工作流 id**；镜头自带首帧时不需要。 */
  imageWorkflowId?: string | null | undefined;
  /** 影片级口型工作流 id（工作流库）；缺省回落全局 JSON 的 lipSyncWorkflow。 */
  lipSyncWorkflowId?: string | null | undefined;
  /** 视觉圣经的禁止项，追加到每镜负向提示词（与 FILM_NEGATIVE 基底并列）。 */
  negativeExtra?: string | null | undefined;
  /** 尾帧接力：auto 自动串同场景同角色硬切相邻镜，off 关闭。 */
  relay?: RelayMode | undefined;
  script: string;
  /** 成片画幅（尺寸表达：比例 + 分辨率 / 比例 + 百万像素 + 倍数）。缺省走视频
   *  场景 16:9 1k；仍传 "1280x720" 这类老字符串时由 `toSizeSpec` 归一。 */
  size?: unknown;
  styleSlug?: string | null | undefined;
  subtitleOn?: boolean | undefined;
  title: string;
  /** 项目基调（如热血 / 日常 / 悬疑）：进分镜系统提示与逐镜提示词固定前缀。 */
  tone?: string | undefined;
  /** 逐镜对白用的 T2S 工作流 id（ISSUE #5244）；不配则只出字幕不出配音。 */
  ttsWorkflowId?: string | null | undefined;
  type?: string | undefined;
  userId: string;
  /** 逐镜生成用的**工作流库视频工作流 id**（本地链路唯一来源，内置模板已移除）。 */
  videoWorkflowId?: string | null | undefined;
  /** 系列视觉圣经（ISSUE #5283）：跨镜共用的色板 / 光线 / 材质 / 禁止清单，随逐镜提示词下发。 */
  visualBible?: string | null | undefined;
  /** 词级字幕开关（ISSUE #5277）。 */
  wordSubtitleOn?: boolean | undefined;
  /** 选型来源（ISSUE #5278）：用户指定或推荐包导入，默认用户。 */
  workflowSource?: SelectionSource | undefined;
};

/** 建片前刚写入 / 刚读到的 production 行（只含成片映射消费的列）。 */
export type ProjectFilmRow = {
  characters?: unknown;
  negativeExtra?: string | null;
  /** 项目级成片规格（比例 / 清晰度 / 输出帧率）；缺省 16:9 / 1080p / 24。 */
  output?: unknown;
  scriptMarkdown?: string | null;
  shots?: unknown;
  title?: string | null;
  type?: string | null;
  visualBible?: string | null;
  workflowDefaults?: unknown;
};
