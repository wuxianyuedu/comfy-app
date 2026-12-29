// ── 成片工作室：配置层（规范 17 §17.2 第①层）────────────────────────────────
// 常量、类型与纯展示映射表 —— 与网络和状态代码分开，视图文件只剩渲染，
// 视觉常量也可以被工具/测试直接引用。

import { DEFAULT_FILM_FRAMES_PER_SHOT, DEFAULT_FILM_OUTPUT_SPEC } from "~/lib/film/film-output";
import { normalizeLipSyncMode, type LipSyncMode } from "~/lib/film/lip-sync";
import { FILM_COMPOSE_SIZE } from "~/lib/film/film-size";
import { fixed } from "~/lib/number-format";
import { isRecord } from "~/lib/is-record";
import { EMPTY_PLACEHOLDER } from "~/lib/display-value";

/* ── 类型（与后端 FilmProject 行的 UI 视图一致，保持对外 API 不变）──
 * 状态族的一份定义在 `~/lib/film/film-status`（服务端编排与本文件原本各抄一份，
 * §12.12 的形态）。这里 re-export 是为对外 API 一字不变，副本删掉。 */

export type { FilmStatus, ShotStatus } from "~/lib/film/film-status";
import type { FilmStatus, ShotStatus } from "~/lib/film/film-status";

export type ShotMode = "txt2img" | "img2video" | "transition";

export type FilmShot = {
  duration: number | null;
  heading: string | null;
  id: string;
  order: number;
  /** 镜头级参数（含片段审批决定 clipDecision / clipRejectReason）。 */
  params?: unknown;
  progress: number;
  prompt: string;
  /** 关联的统一项目镜头 id（Phase 5 回写用）；自由建片时为空。 */
  shotId?: string | null;
  status: ShotStatus;
  videoPath: string | null;
};

export type Film = {
  bgmFadeIn?: number;
  bgmFadeOut?: number;
  bgmLoop?: boolean;
  bgmName: string | null;
  bgmVolume?: number;
  error: string | null;
  finalVideo: string | null;
  fps: number;
  framesPerShot: number;
  id: string;
  logs: Array<{ level: string; msg: string; t: number }> | null;
  progress: number;
  script: string;
  shots: Array<FilmShot>;
  /** 成片画幅：库存的是**尺寸表达 JSON**（`lib/size-presets` 的 `SizeSpec`）；
   *  老行里是 "1280x720" 字符串 —— 展示/消费前用 `toSizeSpec` 归一。 */
  size: string;
  status: FilmStatus;
  styleSlug: string | null;
  subtitleBurnError?: string | null;
  subtitleOn: boolean;
  title: string;
  type: string;
};

/** 时间轴编辑器的镜头条目（当前为设计稿样例数据，未接后端）。 */
export type ShotListItem = {
  duration: string;
  id: string;
  /** 逐镜口型同步开关（项目镜头可切；样例默认 auto）。 */
  lipSync?: LipSyncMode;
  mode: ShotMode;
  name: string;
  selected?: boolean;
  status: ShotStatus;
  /** 该镜已产出的首帧 / 图（项目真实镜头有则显缩略图）。 */
  thumbnailUrl?: string | undefined;
};

/** production 的镜头状态（idle/queued/running/done/failed/stale）→ 成片列表大写态。 */
function shotStatusToFilmStatus(status: unknown): ShotStatus {
  switch (status) {
    case "done": {
      return "SUCCEEDED";
    }
    case "running":
    case "queued": {
      return "RUNNING";
    }
    case "failed": {
      return "FAILED";
    }
    default: {
      return "IDLE";
    }
  }
}

/** 把统一项目的 `production.shots`（unknown 记录）映射为成片左栏的镜头列表（纯函数）。 */
export function productionShotsToShotList(shots: Array<unknown>): Array<ShotListItem> {
  const list: Array<ShotListItem> = [];
  for (const raw of shots) {
    if (!isRecord(raw) || typeof raw["id"] !== "string") {
      continue;
    }
    const name =
      (typeof raw["sceneHeading"] === "string" && raw["sceneHeading"]) ||
      (typeof raw["prompt"] === "string" && raw["prompt"].slice(0, 24)) ||
      `镜头 ${list.length + 1}`;
    const duration =
      typeof raw["duration"] === "number" ? `${fixed(raw["duration"], 1)}s` : EMPTY_PLACEHOLDER;
    const hasImage = Boolean(raw["imageUrl"]);
    list.push({
      id: raw["id"],
      lipSync: normalizeLipSyncMode(raw["lipSync"]),
      name,
      duration,
      mode: hasImage ? "img2video" : "txt2img",
      status: shotStatusToFilmStatus(raw["status"]),
      thumbnailUrl: typeof raw["imageUrl"] === "string" ? raw["imageUrl"] : undefined,
    });
  }
  return list;
}

/** 时间轴上的一段素材条。 */
export type TimelineClip = {
  colorClass: string;
  id: string;
  label: string;
  textColorClass: string;
  width: number /* px proportion */;
};

/* ── 表单默认值（原组件内的 useState 初始值）── */

export const FILM_TITLE = "未命名成片";
export const FILM_TYPE = "short_video";
/** 成片画幅默认值（16:9 1080p → 1920×1080），单一出处见 `lib/film/film-size`。 */
export const FILM_SIZE = FILM_COMPOSE_SIZE;
/** 成片默认输出帧率（24 fps）；视频模型仍按 16 fps 生成、合成时做帧保持。 */
export const FILM_FPS = DEFAULT_FILM_OUTPUT_SPEC.fps;
export const FILM_FRAMES_PER_SHOT = DEFAULT_FILM_FRAMES_PER_SHOT;
export const DEFAULT_SCRIPT =
  "清晨，老咖啡馆里，一位老人正在擦拭相框。阳光斜照进来，他想起年轻时的约定。门外，一个熟悉的身影出现……";

/** 成片生成中的轮询间隔。 */
export const FILM_POLL_MS = 3000;

/**
 * 时长输入的显示格式：一位小数补齐到 5 位（"3" → "003.0"）。看着怪（样例是 "00:03.2"），
 * 但与本轮搬移前的原视图**逐字一致**：本轮只搬不改（§17.6），视觉/文案差异另开 PR。
 */
export function formatShotDuration(seconds: number): string {
  /* 「按一位小数写数」走 `~/lib/number-format`（规范 16 §16.2.4.54）。 */
  return (fixed(seconds, 1) ?? "0.0").padStart(5, "0");
}

/* ── 时间轴样例数据（视觉设计参考）── */

/* 标成**非空数组**：`MOCK_SHOTS[0]` 用作「没选中任何镜头」时的兜底项
 *（`FilmStudio` 的 `selectedShot`），类型上直接是元素而非 `| undefined`。 */
export const MOCK_SHOTS: [ShotListItem, ...Array<ShotListItem>] = [
  {
    id: "shot-1",
    name: "开场 · 城市全景",
    duration: "00:03.2",
    mode: "txt2img",
    status: "SUCCEEDED",
    selected: true,
  },
  {
    id: "shot-2",
    name: "人物特写 · 走向镜头",
    duration: "00:05.0",
    mode: "img2video",
    status: "RUNNING",
  },
  {
    id: "shot-3",
    name: "转场 · 溶解过渡",
    duration: "00:01.5",
    mode: "transition",
    status: "IDLE",
  },
];

export const VIDEO_CLIPS: Array<TimelineClip> = [
  {
    id: "vc-1",
    label: "开场全景",
    width: 180,
    colorClass: "from-primary-600 to-primary-500",
    textColorClass: "text-primary-soft",
  },
  {
    id: "vc-2",
    label: "人物特写",
    width: 220,
    colorClass: "from-warning to-destructive",
    textColorClass: "text-warning-soft",
  },
];

/* ── 纯展示映射表 ── */

export const MODE_LABELS: Record<ShotMode, string> = {
  txt2img: "文生图首帧",
  img2video: "图生视频",
  transition: "自动转场",
};

export const STATUS_BADGE: Record<ShotStatus, { bg: string; label: string; text: string }> = {
  IDLE: { bg: "bg-subtle", text: "text-ink-fainter", label: "待处理" },
  /* #6106：四档语义色收敛 —— 排队 = warning，生成中 = info（不再借品牌紫），
   * 完成 = success，失败 = danger。品牌紫只留给「选中 / 强调」。 */
  QUEUED: {
    bg: "bg-warning/10",
    text: "text-warning-strong",
    label: "排队中",
  },
  RUNNING: {
    bg: "bg-info/10",
    text: "text-info-strong",
    label: "生成中",
  },
  SUCCEEDED: {
    bg: "bg-success/10",
    text: "text-success-strong",
    label: "完成",
  },
  FAILED: {
    bg: "bg-destructive/10",
    text: "text-destructive",
    label: "失败",
  },
  TIMEOUT: {
    bg: "bg-destructive/10",
    text: "text-destructive",
    label: "超时",
  },
};

export const STAGE_LABEL: Record<FilmStatus, string> = {
  PARSING: "分镜解析中",
  GENERATING: "逐镜生成视频中",
  COMPOSING: "合成完整影片中",
  DONE: "影片已完成",
  FAILED: "生成失败",
  CANCELLED: "已取消",
};

/** 成片是否仍在推进（决定进度条与「取消」按钮的显隐）。 */
export function isFilmRunning(status: FilmStatus): boolean {
  return status === "GENERATING" || status === "COMPOSING" || status === "PARSING";
}

/** 成片工作室状态栏所需的读数（把条件收进配置层，视图组件只做渲染）。 */
export type FilmStudioReadiness = { connecting: boolean; online: boolean };

export function filmStudioStatusOf(
  readiness: FilmStudioReadiness,
  input: { ffmpegAvailable: boolean; running: boolean; videoWorkflowId: string },
): {
  canProduce: boolean;
  comfyLabel: string;
  statusDot: "up" | "busy" | "probing" | "down";
  statusText: string;
} {
  const comfyLabel = readiness.connecting
    ? "ComfyUI 连接中"
    : readiness.online
      ? "ComfyUI 在线"
      : "ComfyUI 未连接";
  const canProduce = readiness.online && input.videoWorkflowId !== "" && input.ffmpegAvailable;
  const statusDot = readiness.connecting
    ? "probing"
    : readiness.online
      ? canProduce
        ? "up"
        : "busy"
      : "down";
  const workflowLabel = input.videoWorkflowId === "" ? "未选择视频工作流" : "视频工作流已选择";
  const ffmpegLabel = input.ffmpegAvailable ? "ffmpeg 可用" : "未检测到 ffmpeg";
  const statusText = [
    comfyLabel,
    workflowLabel,
    ffmpegLabel,
    ...(input.running ? ["成片生成中"] : []),
  ].join(" · ");
  return { canProduce, comfyLabel, statusDot, statusText };
}

/** 时间轴左栏选中镜的三档兜底：选中项 → 当前列表首项 → 样例首项。 */
export function pickFilmStudioShot(
  listShots: ReadonlyArray<ShotListItem>,
  sampleShots: ReadonlyArray<ShotListItem>,
  selectedShotId: string,
): ShotListItem {
  const inList = listShots.find((shot) => shot.id === selectedShotId) ?? listShots.at(0);
  const inSample = sampleShots.find((shot) => shot.id === selectedShotId) ?? sampleShots.at(0);
  return inList ?? inSample ?? MOCK_SHOTS[0];
}

/** 非空字符串归一（空串 / 缺省 → null），供预览面板等展示层判状态。 */
export function nonEmptyText(value: string | null | undefined): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** 预览面板的镜头统计与字幕告警摘要。 */
export function filmPreviewSummary(film: Film | null): {
  failedShotCount: number;
  partialFailed: boolean;
  subtitleBurnError: string | null;
  totalShotCount: number;
} {
  const totalShotCount = film?.shots.length ?? 0;
  const failedShotCount =
    film?.shots.filter((shot) => shot.status === "FAILED" || shot.status === "TIMEOUT").length ?? 0;
  return {
    failedShotCount,
    partialFailed: film?.status === "DONE" && failedShotCount > 0,
    subtitleBurnError: nonEmptyText(film?.subtitleBurnError),
    totalShotCount,
  };
}
