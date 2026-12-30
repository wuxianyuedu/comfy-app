"use client";
// ── 成片工作室：业务逻辑层（规范 17 §17.2 第②层）
// 承载表单状态、成片轮询、一键成片/取消/重新合成三个动作与 BGM 上传；
// 视图只消费 controller，不再出现 vanillaApi / fetch。
// 时间轴编辑（镜头列表、播放态、播放头）是纯视觉状态，按规范留在视图层。
// 具体实现拆在同目录的 options / project / actions 三个子 hook 里，这里只做组合。
import type { LipSyncMode } from "~/lib/film/lip-sync";
import type { ClipDecision } from "~/lib/film/clip-approval";
import type { SizeSpec } from "~/lib/media/size-presets";
import type { BgmTrackInfo } from "~/lib/film/bgm-library";
import type { SubtitleCue } from "~/lib/film/subtitles";
import type { Film, ShotListItem } from "../film/film-studio-config";
import { useFilmStudioActions } from "./use-film-studio-actions";
import { useFilmStudioOptions } from "./use-film-studio-options";
import { useFilmSubtitles } from "./use-film-subtitles";
import type { FilmShotSource } from "./use-film-studio-project";
import { useFilmStudioProjectShots } from "./use-film-studio-project";

export type { FilmShotSource } from "./use-film-studio-project";

export type FilmStudioController = {
  /** 当前活跃统一项目 id（无则 null）。 */
  activeProjectId: string | null;
  /** 字幕校对页签：新增一条字幕。 */
  addSubtitleItem: () => void;
  bgmFadeIn: number;
  bgmFadeOut: number;
  bgmLoop: boolean;
  bgmName: string | null;
  bgmTracks: Array<BgmTrackInfo>;
  bgmVolume: number;
  cancel: () => Promise<void>;
  /* 动作 */
  create: () => Promise<void>;
  /** 用当前统一项目的镜头一键成片（走 film.createFromProject）。 */
  createFromProject: () => Promise<void>;
  /** 片段级审批：批准 / 驳回 / 重置单镜片段决定。 */
  decideClip: (filmShotId: string, decision: ClipDecision, reason?: string) => Promise<void>;
  /** ffmpeg 不可用时的降级提示（逐镜可生成，但无法拼接成片）。 */
  ffmpegAvailable: boolean;
  /* 成片状态 */
  film: Film | null;
  /** 预览区展示的帧率。 */
  fps: number;
  imageWorkflowId: string;
  /** 工作流库里可选的图类工作流（文生视频镜头合成首帧用；可选）。 */
  imageWorkflows: Array<{ id: string; name: string }>;
  /** 影片级口型工作流（工作流库 id）；空串 = 沿用全局 JSON 配置。 */
  lipSyncWorkflowId: string;
  /** 工作流库里带 {{audio}} 占位的视频工作流候选。 */
  lipSyncWorkflows: Array<{ id: string; name: string }>;
  loading: boolean;
  /** 该项目的镜头数（`production.shots.length`；无项目 / 无镜头为 0）。 */
  projectShotCount: number;
  /** 该项目镜头的真实列表（左栏渲染，含缩略图 / 状态）。 */
  projectShots: Array<ShotListItem>;
  /** 字幕校对页签：按台词与配音重新对齐（丢弃当前未保存编辑）。 */
  realignSubtitles: () => Promise<void>;
  recompose: () => Promise<void>;
  /** 字幕校对页签：保存后只重跑字幕烧录段。 */
  recomposeSubtitles: () => Promise<void>;
  /** 退回某镜（清产出 + rev 自增 + 刷新列表），让自主 run 重做该镜。 */
  redoShot: (shotId: string) => Promise<void>;
  /** 重载项目镜头列表（评审重生成后刷新左栏）。 */
  reloadProjectShots: () => Promise<void>;
  /** 字幕校对页签：删除一条字幕。 */
  removeSubtitleItem: (index: number) => void;
  /** 只重出被驳回的片段（可指定单镜）。 */
  retakeRejectedClip: (filmShotId?: string) => Promise<void>;
  running: boolean;
  /** 字幕校对页签：保存条目与样式预设。 */
  saveSubtitles: () => Promise<boolean>;
  script: string;
  setBgmFadeIn: (value: number) => void;
  setBgmFadeOut: (value: number) => void;
  setBgmLoop: (value: boolean) => void;
  setBgmName: (value: string | null) => void;
  setBgmVolume: (value: number) => void;
  setImageWorkflowId: (value: string) => void;
  setLipSyncWorkflowId: (value: string) => void;
  setScript: (value: string) => void;
  /** 单镜口型同步开关：写回项目镜头。 */
  setShotLipSync: (shotId: string, mode: LipSyncMode) => Promise<void>;
  setShotSource: (source: FilmShotSource) => void;
  setSubtitleOn: (value: boolean) => void;
  /** 字幕校对页签：切换样式预设。 */
  setSubtitleStyleId: (styleId: string) => void;
  setVideoWorkflowId: (value: string) => void;
  /** 镜头来源（项目镜头 / 剧本自动分镜）与当前活跃项目信息（Phase 5 接入）。 */
  shotSource: FilmShotSource;
  /** 成片画幅（尺寸表达：比例 + 分辨率 / 比例 + 百万像素 + 倍数）。 */
  size: SizeSpec;
  /** 字幕校对页签：当前条目（仅经 hook 走 vanillaApi）。 */
  subtitleItems: Array<SubtitleCue>;
  subtitleOn: boolean;
  subtitlesLoading: boolean;
  subtitlesSaved: boolean;
  subtitlesSaving: boolean;
  subtitleStyleId: string;
  /* 成片参数（目前为常量，保留 setter 以便后续开放编辑） */
  title: string;
  updateSubtitleItem: (index: number, patch: Partial<SubtitleCue>) => void;
  uploadBgmFile: (file: File) => Promise<void>;
  videoWorkflowId: string;
  /** 工作流库里可选的视频工作流（逐镜生成用；本地链路唯一来源）。 */
  videoWorkflows: Array<{ id: string; name: string }>;
};

/**
 * 拉取成片详情并在进行中时启动轮询。
 * 轮询器写成局部函数而非 `useCallback` 自引用——自引用会让 React Compiler
 * 无法校验 memo 化（rh/preserve-manual-memoization），局部函数语义等价。
 */
export function useFilmStudio(projectId?: string | null): FilmStudioController {
  const options = useFilmStudioOptions();
  const project = useFilmStudioProjectShots(projectId);
  const actions = useFilmStudioActions({
    activeProjectId: project.activeProjectId,
    bgmFadeIn: options.bgmFadeIn,
    bgmFadeOut: options.bgmFadeOut,
    bgmLoop: options.bgmLoop,
    bgmName: options.bgmName,
    bgmVolume: options.bgmVolume,
    fps: options.fps,
    frames: options.frames,
    imageWorkflowId: options.imageWorkflowId,
    lipSyncWorkflowId: options.lipSyncWorkflowId,
    projectShotCount: project.projectShotCount,
    refreshBgmLibrary: options.refreshBgmLibrary,
    script: options.script,
    setBgmName: options.setBgmName,
    size: options.size,
    styleSlug: options.styleSlug,
    subtitleOn: options.subtitleOn,
    title: options.title,
    type: options.type,
    videoWorkflowId: options.videoWorkflowId,
  });
  const subtitles = useFilmSubtitles({
    filmId: actions.film?.id ?? null,
    refreshFilm: actions.refreshDetail,
  });

  return {
    title: options.title,
    shotSource: project.shotSource,
    setShotSource: project.setShotSource,
    activeProjectId: project.activeProjectId,
    projectShotCount: project.projectShotCount,
    projectShots: project.projectShots,
    setShotLipSync: project.setShotLipSync,
    videoWorkflows: options.videoWorkflows,
    videoWorkflowId: options.videoWorkflowId,
    setVideoWorkflowId: options.setVideoWorkflowId,
    imageWorkflows: options.imageWorkflows,
    imageWorkflowId: options.imageWorkflowId,
    setImageWorkflowId: options.setImageWorkflowId,
    lipSyncWorkflows: options.lipSyncWorkflows,
    lipSyncWorkflowId: options.lipSyncWorkflowId,
    setLipSyncWorkflowId: options.setLipSyncWorkflowId,
    size: options.size,
    fps: options.fps,
    script: options.script,
    setScript: options.setScript,
    subtitleOn: options.subtitleOn,
    setSubtitleOn: options.setSubtitleOn,
    bgmName: options.bgmName,
    setBgmName: options.setBgmName,
    bgmTracks: options.bgmTracks,
    bgmVolume: options.bgmVolume,
    setBgmVolume: options.setBgmVolume,
    bgmFadeIn: options.bgmFadeIn,
    setBgmFadeIn: options.setBgmFadeIn,
    bgmFadeOut: options.bgmFadeOut,
    setBgmFadeOut: options.setBgmFadeOut,
    bgmLoop: options.bgmLoop,
    setBgmLoop: options.setBgmLoop,
    ffmpegAvailable: options.ffmpegAvailable,
    film: actions.film,
    running: actions.running,
    loading: actions.loading,
    create: actions.create,
    createFromProject: actions.createFromProject,
    decideClip: actions.decideClip,
    retakeRejectedClip: actions.retakeRejectedClip,
    redoShot: project.redoShot,
    reloadProjectShots: project.reloadProjectShots,
    cancel: actions.cancel,
    recompose: actions.recompose,
    subtitleItems: subtitles.items,
    subtitleStyleId: subtitles.styleId,
    subtitlesLoading: subtitles.loading,
    subtitlesSaving: subtitles.saving,
    subtitlesSaved: subtitles.saved,
    addSubtitleItem: subtitles.addItem,
    removeSubtitleItem: subtitles.removeItem,
    setSubtitleStyleId: subtitles.changeStyle,
    updateSubtitleItem: subtitles.updateItem,
    saveSubtitles: subtitles.save,
    recomposeSubtitles: subtitles.recompose,
    realignSubtitles: subtitles.realign,
    uploadBgmFile: actions.uploadBgmFile,
  };
}
