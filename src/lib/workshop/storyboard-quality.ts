/**
 * 分镜质量口径与镜头级审批的纯判据（ISSUE #5216 / FR-QA-03）：只吃归一后的镜头与
 * 角色 id，吐问题清单 / 可生图镜头 / 草图预设。不碰 IO、DB、时钟。
 * 借鉴 Toonflow 的白模预演 + 分镜监看窗、LocalMiniDrama / NovelVids 的镜头级确认。
 */
import { asRecord } from "~/lib/is-record";
import { DEFAULT_ALIGN_MULTIPLE, toSizeSpec, type SizeSpec } from "~/lib/media/size-presets";
import { dialogueBudgetIssues } from "./dialogue-budget";
import { shotAxisFindings, type AxisSide, type ScreenDirection } from "./shot-axis";
import type { Shot, ShotType } from "./types";

/** 质量检查消费的镜头形状（从 Shot 归一，缺字段当空）。 */
export type ShotQualityInput = {
  /** 轴线侧（ISSUE #5308）：相邻镜分属两侧给越轴提示。 */
  axisSide?: AxisSide | undefined;
  characterIds?: ReadonlyArray<string>;
  description?: string;
  /** 台词原文（ISSUE #5305）：有时长再核语速预算。 */
  dialogue?: string | undefined;
  duration?: number | undefined;
  id?: string | undefined;
  index?: number | undefined;
  prompt?: string;
  sceneId?: string;
  /** 画面方向（ISSUE #5308）：相邻镜相反给越轴提示。 */
  screenDirection?: ScreenDirection | undefined;
  /** 景别（ISSUE #5308）：相邻同档给补景别提示。 */
  shotType?: ShotType;
};

/** 一条可读问题：index=0 是整表级，否则是镜号（1 起）。 */
export type StoryboardIssue = {
  index: number;
  /** 可机读的问题类别；阻断判定统一看 `severity`。 */
  kind?:
    | "duplicate-shot-id"
    | "duplicate-shot-index"
    | "unknown-character"
    | "unknown-scene"
    | "shot-scale-flat"
    | "axis-violation"
    | "duration-scale";
  message: string;
  /** 自主 run 的逐镜生图闸：blocking 停止生图并落 failed，warning 只写日志。 */
  severity: "blocking" | "warning";
};

/** 分镜质量回包形状：blocking / warnings 都是可直接展示或转发的消息串。 */
export type StoryboardQualitySummary = {
  blocking: Array<string>;
  warnings: Array<string>;
};

/** 外来 `characters`（可能是 JSON 列）里的可用 id；只认非空字符串。 */
export function characterIdsOf(characters: unknown): Array<string> {
  if (!Array.isArray(characters)) {
    return [];
  }
  const ids: Array<string> = [];
  for (const item of characters) {
    const id = asRecord(item)?.["id"];
    if (typeof id === "string" && id !== "") {
      ids.push(id);
    }
  }
  return ids;
}

/**
 * 四条只读口径：① 出场角色都能指到真实角色；② 提示词与画面描述不同（改输入后
 * 必须重算）；③ 台词语速预算（ISSUE #5305，超载/临界提示，不阻断）；④ 总时长与目标
 * 同量级（全空 / 全 0 不可用）。镜头顺序由调用方保证。
 */
export function checkStoryboardQuality(opts: {
  characterIds: ReadonlyArray<string>;
  /** 已知场景 id；缺省不核对 sceneId（老调用方不传就不新增判据）。 */
  sceneIds?: ReadonlyArray<string>;
  shots: ReadonlyArray<ShotQualityInput>;
  targetDurationSec?: number | null | undefined;
}): Array<StoryboardIssue> {
  const { characterIds, sceneIds, shots, targetDurationSec } = opts;
  const known = new Set(characterIds);
  const knownScenes = sceneIds === undefined ? null : new Set(sceneIds);
  const issues: Array<StoryboardIssue> = [];
  shots.forEach((shot, i) => {
    const no = i + 1;
    for (const id of shot.characterIds ?? []) {
      if (!known.has(id)) {
        issues.push({
          index: no,
          kind: "unknown-character",
          message: `第 ${no} 镜引用了不存在的角色 ${id}`,
          severity: "blocking",
        });
      }
    }
    const sceneId = (shot.sceneId ?? "").trim();
    if (knownScenes !== null && sceneId !== "" && !knownScenes.has(sceneId)) {
      issues.push({
        index: no,
        kind: "unknown-scene",
        message: `第 ${no} 镜引用了不存在的场景 ${sceneId}`,
        severity: "blocking",
      });
    }
    const prompt = (shot.prompt ?? "").trim();
    const description = (shot.description ?? "").trim();
    if (prompt !== "" && prompt === description) {
      issues.push({
        index: no,
        message: `第 ${no} 镜提示词与画面描述相同，未体现场景/角色/风格输入`,
        severity: "warning",
      });
    }
    /* 台词语速预算（ISSUE #5305）：形状不对（无时长/无台词）由纯函数自行跳过。 */
    for (const message of dialogueBudgetIssues(shot)) {
      issues.push({ index: no, message: `第 ${no} 镜${message}`, severity: "warning" });
    }
  });

  issues.push(...duplicateShotIssues(shots));

  if (shots.length === 0) {
    issues.push({
      index: 0,
      message: "没有分镜镜头，无法进入逐镜生图",
      severity: "blocking",
    });
    return issues;
  }

  if (shots.every((shot) => (shot.characterIds ?? []).length === 0)) {
    issues.push({
      index: 0,
      message: "全部镜头都没有关联角色，分镜不可用",
      severity: "blocking",
    });
  }

  /* 景别阶梯 + 轴线：跨相邻镜的整体判据，一条问题记在整表级（index 0）。
   * 越轴会让观众空间崩塌 → blocking；同景别仅 warning（由定向重拆尝试修正）。 */
  for (const finding of shotAxisFindings(shots)) {
    issues.push({
      index: 0,
      kind: finding.kind,
      message: finding.message,
      severity: finding.kind === "axis-violation" ? "blocking" : "warning",
    });
  }

  const total = shots.reduce((sum, shot) => sum + Math.max(0, shot.duration ?? 0), 0);
  if (total <= 0) {
    issues.push({ index: 0, message: "镜头时长之和为 0，分镜不可用", severity: "blocking" });
  } else if (typeof targetDurationSec === "number" && targetDurationSec > 0) {
    const ratio = total / targetDurationSec;
    if (ratio < 0.2 || ratio > 5) {
      issues.push({
        index: 0,
        kind: "duration-scale",
        message: `镜头总时长 ${Math.round(total * 100) / 100}s 与目标 ${targetDurationSec}s 不在同一量级`,
        severity: "blocking",
      });
    }
  }
  return issues;
}

/** 分镜质量口径的整表判据（供 Shot 数组调用；与 checkStoryboardQuality 同一份实现）。 */
export function storyboardQualityOf(opts: {
  characters?: unknown;
  scenes?: unknown;
  shots: ReadonlyArray<Shot>;
  targetDurationSec?: number | null;
}): Array<StoryboardIssue> {
  return checkStoryboardQuality({
    characterIds: characterIdsOf(opts.characters),
    ...(Array.isArray(opts.scenes) ? { sceneIds: characterIdsOf(opts.scenes) } : {}),
    shots: opts.shots.map((shot) => ({
      axisSide: shot.axisSide,
      characterIds: shot.characterIds,
      description: shot.description,
      dialogue: shot.dialogue,
      duration: shot.duration,
      id: shot.id,
      index: shot.index,
      prompt: shot.prompt,
      sceneId: shot.sceneId,
      screenDirection: shot.screenDirection,
      shotType: shot.shotType,
    })),
    targetDurationSec: opts.targetDurationSec,
  });
}

/** 分镜规划后可定向重拆修复的问题类别（结构 / 景别 / 轴线 / 时长量级）。 */
export function repairableStoryboardIssues(
  issues: ReadonlyArray<StoryboardIssue>,
): Array<StoryboardIssue> {
  return issues.filter(
    (issue) =>
      issue.kind === "shot-scale-flat" ||
      issue.kind === "axis-violation" ||
      issue.kind === "duration-scale",
  );
}

function duplicateShotIssues(shots: ReadonlyArray<ShotQualityInput>): Array<StoryboardIssue> {
  const idPositions = new Map<string, Array<number>>();
  const indexPositions = new Map<number, Array<number>>();
  shots.forEach((shot, i) => {
    const no = i + 1;
    const id = (shot.id ?? "").trim();
    if (id !== "") {
      const list = idPositions.get(id) ?? [];
      list.push(no);
      idPositions.set(id, list);
    }
    if (typeof shot.index === "number" && Number.isFinite(shot.index)) {
      const list = indexPositions.get(shot.index) ?? [];
      list.push(no);
      indexPositions.set(shot.index, list);
    }
  });
  const issues: Array<StoryboardIssue> = [];
  for (const [id, positions] of idPositions) {
    if (positions.length > 1) {
      issues.push({
        index: 0,
        kind: "duplicate-shot-id",
        message: `镜头 id 重复：${id}（第 ${positions.join("、")} 镜）`,
        severity: "blocking",
      });
    }
  }
  for (const [index, positions] of indexPositions) {
    if (positions.length > 1) {
      issues.push({
        index: 0,
        kind: "duplicate-shot-index",
        message: `镜号重复：${index}（第 ${positions.join("、")} 镜）`,
        severity: "blocking",
      });
    }
  }
  return issues;
}

/** 质量判据 → MCP / 回包同形的 blocking / warnings 两份消息串。 */
export function summarizeStoryboardQuality(
  issues: ReadonlyArray<StoryboardIssue>,
): StoryboardQualitySummary {
  const blocking: Array<string> = [];
  const warnings: Array<string> = [];
  for (const issue of issues) {
    if (issue.severity === "blocking") {
      blocking.push(issue.message);
    } else {
      warnings.push(issue.message);
    }
  }
  return { blocking, warnings };
}

/**
 * 单镜生图闸：人工驳回或该镜 / 整表级 blocking 都拒绝提交，返回可读原因。
 * 找不到目标镜头时返回空数组，由调用方沿用原有的「镜头不存在」错误。
 */
export function shotGenerationBlockers(opts: {
  issues: ReadonlyArray<StoryboardIssue>;
  shotId: string;
  shots: ReadonlyArray<{ approved?: boolean; id: string }>;
}): Array<string> {
  const position = opts.shots.findIndex((shot) => shot.id === opts.shotId);
  if (position === -1) {
    return [];
  }
  const reasons: Array<string> = [];
  const seen = new Set<string>();
  if (opts.shots[position]?.approved === false) {
    reasons.push(`镜头 ${opts.shotId} 已被人工驳回（approved=false）`);
    seen.add(`镜头 ${opts.shotId} 已被人工驳回（approved=false）`);
  }
  const shotNo = position + 1;
  for (const issue of opts.issues) {
    if (issue.severity !== "blocking") {
      continue;
    }
    if (issue.index !== 0 && issue.index !== shotNo) {
      continue;
    }
    if (!seen.has(issue.message)) {
      seen.add(issue.message);
      reasons.push(issue.message);
    }
  }
  return reasons;
}

/** 分镜总时长相对单集目标时长的偏差读数（目标未设时返回 null）。 */
export type StoryboardDurationReadout = {
  deviationPct: number;
  deviationSec: number;
  message: string;
  targetSec: number;
  totalSec: number;
};

function roundDuration(value: number): number {
  return Math.round(value * 100) / 100;
}

/** 目标时长与总时长的可读偏差；UI 质量面板与 run 摘要共用同一份文案。 */
export function storyboardDurationReadout(
  shots: ReadonlyArray<Pick<ShotQualityInput, "duration">>,
  targetDurationSec?: number | null,
): StoryboardDurationReadout | null {
  if (typeof targetDurationSec !== "number" || !(targetDurationSec > 0)) {
    return null;
  }
  const totalSec = roundDuration(
    shots.reduce((sum, shot) => sum + Math.max(0, shot.duration ?? 0), 0),
  );
  const deviationSec = roundDuration(totalSec - targetDurationSec);
  const deviationPct = Math.round((deviationSec / targetDurationSec) * 1000) / 10;
  const sign = (value: number): string => (value > 0 ? "+" : "");
  return {
    deviationPct,
    deviationSec,
    message: `分镜总时长 ${totalSec}s / 目标 ${targetDurationSec}s（偏差 ${sign(deviationSec)}${deviationSec}s，${sign(deviationPct)}${deviationPct}%）`,
    targetSec: targetDurationSec,
    totalSec,
  };
}

/**
 * 正式生图只消费已批准镜头。`approved === false` 才是未批准：历史镜头没有这个键，
 * 一律当已批准，避免升级后整批老分镜突然全部停住。
 */
export function approvableShotIds(shots: ReadonlyArray<{ approved?: boolean; id: string }>): {
  blocked: Array<string>;
  ids: Array<string>;
} {
  const blocked: Array<string> = [];
  const ids: Array<string> = [];
  for (const shot of shots) {
    if (shot.approved === false) {
      blocked.push(shot.id);
    } else {
      ids.push(shot.id);
    }
  }
  return { blocked, ids };
}

/**
 * 镜头级人工审批写入（FR-QA-03 ⑤ / ISSUE #5216）：返回新数组、不改原对象、不触发
 * 任何提示词重算；`approved===false` 驳回（不进正式生图）、`approved===true` 批准；
 * 找不到 id 返回同内容的新数组。读取端判据仍是 `approvableShotIds`（缺省视为已批准）。
 */
export function setShotApproved<T extends { approved?: boolean; id: string }>(
  shots: ReadonlyArray<T>,
  shotId: string,
  approved: boolean,
): Array<T> {
  const next = shots.map((shot) => (shot.id === shotId ? { ...shot, approved } : shot));
  const found = shots.some((shot) => shot.id === shotId);
  return found ? next : [...shots];
}

/** 草图预设：保留镜头比例，压到 0.25M 低分辨率（少算力），不另走一套工作流。 */
export function previewSizeOf(params: unknown): SizeSpec {
  const size = toSizeSpec(asRecord(params)?.["size"]);
  return { clarity: "0.25M", multiple: DEFAULT_ALIGN_MULTIPLE, ratio: size.ratio };
}

/** 镜头已持久化的草图/正式共用种子：非负安全整数才算有效，否则视为未定种。 */
export function shotSeedOf(params: unknown): number | null {
  const seed = asRecord(params)?.["seed"];
  return typeof seed === "number" && Number.isSafeInteger(seed) && seed >= 0 ? seed : null;
}
