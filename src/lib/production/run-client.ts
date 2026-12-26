// 统一项目 AI 自主执行 run 的前端读写客户端（Phase 6 · P6-3）。
//
// 薄封装 tRPC `run.*`：status / start / pause / resume / approve / cancel，统一返回归一后的
// `{ run, action }`（run 经 `normalizeProductionRun` 宽容服务端任意 JSON，action 是纯规划器的
// 「下一步动作」）。放 src/lib/<domain>-client 层，视图/hook 不经手 vanillaApi（对齐 §17）。
import { vanillaApi } from "~/trpc/vanilla";
import {
  normalizeProductionRun,
  type ApprovalMode,
  type ProductionRun,
  type RelayMode,
  type RunAction,
  type RunSource,
} from "~/lib/production/run-types";
import type {
  CharacterVerdictMode,
  HumanVerdict,
  ReviewMode,
  ReviewVerdict,
} from "~/lib/production/review-types";
import type { ScriptRevisionView } from "~/lib/production/script-revision";
import type { FarmQuotaPolicy } from "~/lib/production/render-farm";

export type RunSnapshot = {
  action: RunAction;
  run: ProductionRun;
};

const IDLE_SNAPSHOT: RunSnapshot = {
  run: normalizeProductionRun(null),
  action: { kind: "idle" },
};

/** 归一 tRPC 回包（run/action 已是服务端类型，这里只兜 run 的脏 JSON）。 */
function toSnapshot(res: { action: RunAction; run: ProductionRun }): RunSnapshot {
  return { run: normalizeProductionRun(res.run), action: res.action };
}

/** 读当前 run + 下一步动作；无活跃项目 → idle。 */
export async function fetchRunStatus(projectId: string): Promise<RunSnapshot> {
  if (!projectId) {
    return IDLE_SNAPSHOT;
  }
  const res = await vanillaApi.run.status.query({ projectId });
  return toSnapshot(res);
}

export type StartRunInput = {
  approvalMode?: ApprovalMode;
  /** 生图后自动逐镜评审、不合格自动抽卡重生成（有界重试）。 */
  autoReview?: boolean;
  budgetCap?: number | null;
  budgetUnit?: "money" | "gpuSeconds";
  draftFirst?: boolean;
  estimatedCost?: number | null;
  executionWindow?: { days?: Array<number>; end: string; start: string } | null;
  goal?: string;
  imageWorkflowId?: string;
  relay?: RelayMode;
  /** Skill 阶段策略 slug：阶段提示词 / 负向词 / 阈值 / 张数由该 skill 决定。 */
  skillSlug?: string;
  /** 触发来源（界面 / CLI / MCP）；界面据此标注谁在操作。 */
  source?: RunSource;
  unitPrices?: { apiPerCall?: number; gpuPerSecond?: number };
  videoWorkflowId?: string;
};

/** 界面可选的 Skill 阶段策略项（只暴露可运行所需字段）。 */
export type RunSkillOption = {
  name: string;
  slug: string;
};

/** 拉取可用 skill 列表（供 run 启动面板选择；读取失败返回空列表，不阻断启动）。 */
export async function listRunSkills(): Promise<Array<RunSkillOption>> {
  try {
    const res = await vanillaApi.skill.list.query();
    const options: Array<RunSkillOption> = [];
    for (const skill of res.skills) {
      if (typeof skill.slug === "string" && skill.slug.trim() !== "") {
        options.push({ name: skill.name, slug: skill.slug });
      }
    }
    return options;
  } catch {
    /* catch-ignore: 列表读取失败只让下拉为空，run 仍可用默认口径启动 */
    return [];
  }
}

/** 启动 / 重启自主执行（引擎会在服务端 fire-and-forget 推进到下一个停点）。 */
export async function startRun(projectId: string, input: StartRunInput): Promise<RunSnapshot> {
  const res = await vanillaApi.run.start.mutate({ projectId, ...input });
  return toSnapshot(res);
}

export async function pauseRun(projectId: string): Promise<RunSnapshot> {
  const res = await vanillaApi.run.pause.mutate({ projectId });
  return toSnapshot(res);
}

export async function resumeRun(projectId: string): Promise<RunSnapshot> {
  const res = await vanillaApi.run.resume.mutate({ projectId });
  return toSnapshot(res);
}

export async function approveRun(projectId: string, appendBudget?: number): Promise<RunSnapshot> {
  const res = await vanillaApi.run.approve.mutate({
    projectId,
    ...(appendBudget === undefined ? {} : { appendBudget }),
  });
  return toSnapshot(res);
}

export async function cancelRun(projectId: string): Promise<RunSnapshot> {
  const res = await vanillaApi.run.cancel.mutate({ projectId });
  return toSnapshot(res);
}

/* ── AI 评审（Phase 8 · P8-1b）：文本评审 + 不合格重生成，均走 run.* 端点 ── */

/** 评审一个分镜镜头（文本），返回判定（服务端已落库到 `shot.review`）。 */
export async function reviewShot(projectId: string, shotId: string): Promise<ReviewVerdict> {
  const res = await vanillaApi.run.reviewShot.mutate({ projectId, shotId });
  return res.verdict;
}

/** 评审一张角色卡（文本），返回判定（服务端已落库到 `character.review`）。 */
export async function reviewCharacter(
  projectId: string,
  characterId: string,
): Promise<ReviewVerdict> {
  const res = await vanillaApi.run.reviewCharacter.mutate({
    projectId,
    characterId,
  });
  return res.verdict;
}

/** 评审整份剧本（FR-QA-07 ② · #2477），返回判定与完整分数曲线（服务端已落库 `production.scriptReview` 列）。 */
export async function reviewScript(projectId: string): Promise<{
  history: Array<ReviewVerdict>;
  verdict: ReviewVerdict;
}> {
  return vanillaApi.run.reviewScript.mutate({ projectId });
}

/**
 * 视觉评审一个分镜镜头的生图（P8-2 · #2479），返回判定（服务端已落库到 `shot.imageReview`）。
 * 没图 / 找不到镜头时服务端抛可行动错误。
 */
export async function reviewShotImage(projectId: string, shotId: string): Promise<ReviewVerdict> {
  const res = await vanillaApi.run.reviewShotImage.mutate({
    projectId,
    shotId,
  });
  return res.verdict;
}

/** 视觉评审一个分镜镜头的视频（首 / 中 / 末三帧 + 定妆照），判定写回 videoQC / videoReview。 */
export async function reviewShotVideo(projectId: string, shotId: string): Promise<ReviewVerdict> {
  const res = await vanillaApi.run.reviewShotVideo.mutate({
    projectId,
    shotId,
  });
  return res.verdict;
}

/* ── 人工裁决与人工评分（FR-QA-07 人工侧 · #2480）─────────────────────────── */

/** 人工裁决一条镜头 / 角色卡（approved / rejected + 一句话理由），返回落库后的裁决。 */
export async function setHumanVerdict(
  projectId: string,
  kind: "shot" | "character",
  targetId: string,
  pass: boolean,
  note = "",
): Promise<HumanVerdict> {
  const res = await vanillaApi.run.setHumanVerdict.mutate({
    projectId,
    kind,
    targetId,
    pass,
    note,
  });
  return res.humanVerdict;
}

/**
 * 人工裁决一张角色卡（#2623）：否决时带处理方式（重提取 / 定向改写）。
 * 返回落库后的裁决（含当前 rev 快照）。
 */
export async function setHumanCharacterVerdict(
  projectId: string,
  characterId: string,
  pass: boolean,
  note = "",
  mode: CharacterVerdictMode = "rewrite",
): Promise<HumanVerdict> {
  const res = await vanillaApi.run.setHumanCharacterVerdict.mutate({
    projectId,
    characterId,
    pass,
    note,
    mode,
  });
  return res.humanVerdict;
}

/** 人工评分一个镜头（0~5；null = 清除）。写 `shot.humanRating`。 */
export async function setHumanRating(
  projectId: string,
  shotId: string,
  rating: number | null,
): Promise<void> {
  await vanillaApi.run.setHumanRating.mutate({ projectId, shotId, rating });
}

/** 人工裁决整份剧本；裁决快照带当前剧本指纹（规划器据此豁免 AI 复评）。 */
export async function setScriptHumanVerdict(
  projectId: string,
  pass: boolean,
  note = "",
): Promise<HumanVerdict> {
  const res = await vanillaApi.run.setScriptHumanVerdict.mutate({
    projectId,
    pass,
    note,
  });
  return res.humanVerdict;
}

/** 校准读数（只读）：人评分 ⇄ AI 评分的偏差聚合（调 rubric 的依据）。 */
export async function fetchReviewCalibration(projectId: string) {
  return vanillaApi.run.reviewCalibration.query({ projectId });
}

/**
 * 按评审判定定向改写剧本（FR-QA-07 ④ · #2478），返回改写后的完整剧本 Markdown
 * （旧版服务端已留档到 `scriptReview.revisions`；调用方负责把新剧本喂回编辑器）。
 */
export async function reviseScript(projectId: string): Promise<string> {
  const res = await vanillaApi.run.reviseScript.mutate({ projectId });
  return res.markdown;
}

export type ScriptRevisionsResult = {
  versions: Array<ScriptRevisionView>;
};

export type RestoreScriptRevisionResult = {
  markdown: string;
  restoredId: string;
  undoRevisionId: string | null;
};

/** 剧本历史版本列表；无活跃项目 → 空列表，不发请求。 */
export async function listScriptRevisions(projectId: string): Promise<ScriptRevisionsResult> {
  if (!projectId) {
    return { versions: [] };
  }
  return vanillaApi.run.scriptRevisions.query({ projectId });
}

/** 回退到指定剧本历史版本；返回写回的剧本与可撤销版本 id。 */
export async function restoreScriptRevision(
  projectId: string,
  revisionId: string,
): Promise<RestoreScriptRevisionResult> {
  return vanillaApi.run.restoreScriptRevision.mutate({ projectId, revisionId });
}

/**
 * 评审不合格后的重生成（镜头）：gacha=同提示词换种子重出，reprompt=据评审意见改写提示词再重出。
 * 服务端把镜头退回（rev 自增）交规划器重新纳入；本函数只负责发起 + 落库，不主动起 run。
 */
export async function regenerateShot(
  projectId: string,
  shotId: string,
  mode: ReviewMode,
  newPrompt?: string,
): Promise<void> {
  await vanillaApi.run.regenerateShot.mutate({
    projectId,
    shotId,
    mode,
    ...(newPrompt === undefined ? {} : { newPrompt }),
  });
}

/** 抽卡优选的候选判定（FR-QA-04④ · #2612）：服务端逐张视觉评审后的原值。 */
export type AutoselectCandidateScore = {
  imageUrl: string | null;
  taskId: string;
  verdict: ReviewVerdict | null;
};

export type AutoselectShotResult = {
  candidates: Array<AutoselectCandidateScore>;
  winnerImageUrl: string;
  winnerTaskId: string;
  winnerVerdict: ReviewVerdict;
};

/** 对同一镜头的 2~4 个候选任务做抽卡优选（run.autoselectShot）；回写由调用方
 *  经镜头草稿完成（字段所有权见 #2615）。 */
export async function autoselectShot(
  projectId: string,
  shotId: string,
  taskIds: Array<string>,
): Promise<AutoselectShotResult> {
  return vanillaApi.run.autoselectShot.mutate({
    projectId,
    shotId,
    taskIds,
  });
}

/** 读取 Render Farm 节点在线态与配额配置（薄封装 tRPC `farm.status`）。 */
export async function fetchFarmStatus() {
  return vanillaApi.farm.status.query();
}

/** 更新 Render Farm 配额配置（薄封装 tRPC `farm.setQuota`）。 */
export async function updateFarmQuota(policy: FarmQuotaPolicy) {
  return vanillaApi.farm.setQuota.mutate(policy);
}
