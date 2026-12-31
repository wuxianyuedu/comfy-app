/* sequential-await: 逐角色顺序评审并写回，保证每个角色的判定与日志顺序稳定 */
// run 引擎的**剧本侧执行器**（ISSUE #6455 从 `run-engine.ts` 拆出）：生成剧本 / 角色 /
// 分镜 / 剧本评审 / 剧本返修。每个执行器只做一件事，写回走 `patchContent`。

import { logger } from "~/lib/core/logger";
import { completeLLM, getLLMConfig } from "~/lib/llm/server";
import { buildScriptMarkdownMessages } from "~/lib/llm/prompts";
import { validateScriptScenes } from "~/lib/workshop/script-quality";
import {
  normalizeGeneratedScriptTitle,
  parseIdeaToScenesDetailed,
} from "~/lib/workshop/script-parser";
import { scriptVisualBibleConflicts } from "~/lib/workshop/visual-bible-conflicts";
import type { Scene } from "~/lib/workshop/types";
import {
  appendRunStep,
  scriptDigestOf,
  REVIEW_MAX_RETRY,
  SCRIPT_REVIEW_SCORE_THRESHOLD,
  type ProductionRun,
} from "~/lib/production/run-types";
import { reviewScoreMean } from "~/lib/production/review-types";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { writeAiContentPatch } from "~/server/lib/change-request";
import { fixed } from "~/lib/number-format";
import { displayValue } from "~/lib/display-value";
import { reviewContent, reviewScript, reviseScript } from "~/server/agent/review";
import { errorMessage, errorText } from "~/lib/error-message";
import { asRecord } from "~/lib/is-record";
import { omitKey } from "~/lib/omit-key";
import { stagePolicyAsStyleRef } from "~/lib/production/skill-stage-policy-ref";
import {
  repairableStoryboardIssues,
  storyboardDurationReadout,
  storyboardQualityOf,
} from "~/lib/workshop/storyboard-quality";
import { targetDurationSecOfProject } from "./review-script-target";
import { characterListSchema } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

import { projectMeta, type ExecResult } from "./run-engine-execs-shared";
import { resolveRunStagePolicy, skillPromptBlock } from "./run-skill-policy";
import { draftStoryboardFromScript, resolveStoryboardScenes } from "./run-storyboard-draft";

export async function execScript(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<ExecResult> {
  const policy = await resolveRunStagePolicy(run, "script", { projectId });
  const cfg = await getLLMConfig(policy.model ? { model: policy.model } : undefined);
  const idea = `${run.goal.trim() || row.title}${skillPromptBlock(policy)}`;
  const meta = {
    ...projectMeta(row),
    visualBible: run.visualBible || row.visualBible || "",
    negativeExtra: run.negativeExtra || row.negativeExtra || "",
  };
  const existingCharacters = Array.isArray(row.characters) ? row.characters : [];
  const raw = (
    await completeLLM(
      cfg,
      buildScriptMarkdownMessages(meta, idea, { characters: existingCharacters }),
    )
  ).trim();
  const md = normalizeGeneratedScriptTitle(raw, meta.title);
  if (!md) {
    return { ok: false, error: "模型未返回剧本内容" };
  }
  const conflicts = scriptVisualBibleConflicts(md, meta);
  if (conflicts.length > 0) {
    logger.warn(`[run] project=${projectId} 剧本与视觉圣经不一致：${conflicts.join("；")}`);
  }
  /* 慢 IO 在锁外；写回内容列在 per-project 锁内串行化（ISSUE #3850），避免与
   * 其他写者（工坊保存/评审/人工裁决/生图回写等）并发覆盖整列。 */
  const parsedScenes = parseIdeaToScenesDetailed(md, projectMeta(row)).scenes;
  await withProductionContentLock(projectId, async () => {
    await writeAiContentPatch({
      userId,
      projectId,
      run,
      patch: { scriptMarkdown: md, scenes: parsedScenes },
      reason: "run.generate_script：AI 生成剧本",
    });
  });
  const conflictNote = conflicts.length > 0 ? `；视觉圣经提示：${conflicts.join("；")}` : "";
  return { ok: true, summary: `已生成剧本（${md.length} 字）${conflictNote}` };
}

export { execCharacters } from "./run-engine-characters";

/**
 * 角色卡文本评审执行器：逐角色复用 `reviewContent(..., "character", ...)`，
 * 结果写回 run 的 reviewed / failed / unreviewed 状态；评审失败也留日志与人工停点。
 */
export async function execReviewCharacters(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
  characterIds: Array<string>,
): Promise<ExecResult> {
  const revById = new Map<string, number>();
  if (Array.isArray(row.characters)) {
    for (const item of row.characters) {
      const rec = asRecord(item);
      if (rec !== null && typeof rec["id"] === "string") {
        const rev = typeof rec["rev"] === "number" && Number.isFinite(rec["rev"]) ? rec["rev"] : 0;
        revById.set(rec["id"], rev);
      }
    }
  }
  const reviewed = { ...run.reviewedCharacterRev };
  let failed = { ...run.failedCharacterReviewRev };
  const unreviewed = new Set(run.unreviewedCharacterIds);
  let nextRun = run;
  const logStep = (ok: boolean, detail: string): void => {
    nextRun = appendRunStep(nextRun, {
      ts: new Date().toISOString(),
      kind: "review_characters",
      ok,
      detail,
    });
  };
  let passed = 0;
  let failedCount = 0;
  let unreviewedCount = 0;
  for (const id of characterIds) {
    try {
      const verdict = await reviewContent(userId, projectId, "character", id);
      const rev = revById.get(id) ?? 0;
      const reason = [...verdict.issues, verdict.suggestion]
        .filter((part) => part.trim() !== "")
        .join("；");
      if (verdict.pass) {
        reviewed[id] = rev;
        failed = omitKey(failed, id);
        unreviewed.delete(id);
        passed += 1;
        logStep(true, `角色卡 ${id} 评审通过${reason ? `：${reason}` : ""}`);
      } else {
        failed[id] = rev;
        unreviewed.delete(id);
        failedCount += 1;
        logStep(false, `角色卡 ${id} 评审未通过${reason ? `：${reason}` : ""}`);
      }
    } catch (error: unknown) {
      const detail = errorText(error, `角色卡 ${id} 评审失败`);
      logger.warn(`[run] project=${projectId} ${detail}`);
      unreviewed.add(id);
      unreviewedCount += 1;
      logStep(false, detail);
    }
  }
  const parts = [`${passed} 通过`];
  if (failedCount > 0) {
    parts.push(`${failedCount} 未通过`);
  }
  if (unreviewedCount > 0) {
    parts.push(`${unreviewedCount} 未评审`);
  }
  return {
    ok: true,
    summary: `角色卡评审：${parts.join(" / ")}`,
    run: {
      ...nextRun,
      reviewedCharacterRev: reviewed,
      failedCharacterReviewRev: failed,
      unreviewedCharacterIds: [...unreviewed],
    },
  };
}

type StoryboardDraft = Awaited<ReturnType<typeof draftStoryboardFromScript>>;

async function applyStoryboardQualityReplan(args: {
  buildDraft: (revisionNotes?: Array<string>) => Promise<StoryboardDraft>;
  projectId: string;
  row: Production;
  run: ProductionRun;
  scenes: Array<Scene>;
  targetDurationSec: number | null;
}): Promise<{ draft: StoryboardDraft; replanNote: string }> {
  let draft = await args.buildDraft();
  let replanNote = "";
  if (!args.run.autoReview) {
    return { draft, replanNote };
  }
  const repairIssues = repairableStoryboardIssues(
    storyboardQualityOf({
      characters: args.row.characters,
      scenes: args.scenes,
      shots: draft.shots,
      targetDurationSec: args.targetDurationSec,
    }),
  );
  if (repairIssues.length === 0) {
    return { draft, replanNote };
  }
  const notes = repairIssues.map((issue) => issue.message);
  logger.warn(
    `[run] project=${args.projectId} 分镜质量评审未通过，定向重拆一次：${notes.join("；")}`,
  );
  const repaired = await args.buildDraft(notes);
  if (repaired.shots.length === 0) {
    logger.warn(`[run] project=${args.projectId} 定向重拆未返回可用镜头，保留首版分镜`);
    return { draft, replanNote };
  }
  draft = repaired;
  replanNote = "；分镜质量评审未通过，已定向重拆 1 次";
  const blocking = repairableStoryboardIssues(
    storyboardQualityOf({
      characters: args.row.characters,
      scenes: args.scenes,
      shots: draft.shots,
      targetDurationSec: args.targetDurationSec,
    }),
  ).filter((issue) => issue.severity === "blocking");
  if (blocking.length > 0) {
    const detail = blocking.map((issue) => issue.message).join("；");
    logger.warn(`[run] project=${args.projectId} 定向重拆后仍有阻断：${detail}`);
    replanNote += `（仍有阻断：${detail}）`;
  }
  return { draft, replanNote };
}

export async function execStoryboard(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<ExecResult> {
  if (!row.scriptMarkdown.trim()) {
    return { ok: false, error: "剧本为空，无法规划分镜" };
  }
  const sceneCheck = validateScriptScenes(row.scriptMarkdown);
  if (!sceneCheck.ok) {
    return { ok: false, error: `剧本不可拆：${sceneCheck.issues.join("；")}` };
  }
  const policy = await resolveRunStagePolicy(run, "storyboard", { projectId });
  const skillStyle = stagePolicyAsStyleRef(policy);
  const [cfg, targetDurationSec] = await Promise.all([
    getLLMConfig(policy.model ? { model: policy.model } : undefined),
    targetDurationSecOfProject(projectId),
  ]);
  /* 角色卡来自 JSON 列：逐项收窄成对象再喂给共用的名字匹配（界面通道同一条规则）。 */
  const characters: Array<{ id?: unknown; name?: unknown }> = [];
  if (Array.isArray(row.characters)) {
    for (const item of row.characters) {
      const rec = asRecord(item);
      if (rec !== null) {
        characters.push(rec);
      }
    }
  }
  const parsedCharacters = characterListSchema.safeParse(row.characters);
  const fullCharacters = parsedCharacters.success ? parsedCharacters.data : [];
  const knownNames = characters
    .filter((c) => typeof c.name === "string" && c.name !== "")
    .map((c) => String(c.name));
  const resolvedScenes = resolveStoryboardScenes(row);
  const scenes = resolvedScenes.scenes;
  const buildDraft = (revisionNotes: Array<string> = []) =>
    draftStoryboardFromScript({
      cfg,
      characters,
      fullCharacters,
      knownNames,
      revisionNotes,
      row,
      run,
      scenes,
      skillName: policy.skillName,
      skillStyle: skillStyle ?? undefined,
      stylePrompt: policy.promptFragment,
      targetDurationSec,
    });
  const { draft, replanNote } = await applyStoryboardQualityReplan({
    buildDraft,
    projectId,
    row,
    run,
    scenes,
    targetDurationSec,
  });
  const { planNotice, shots } = draft;
  if (planNotice !== "") {
    logger.warn(`[run] project=${projectId} 分镜规划：${planNotice}`);
  }
  if (shots.length === 0) {
    return { ok: false, error: "未解析出分镜镜头" };
  }
  /* 慢 IO 在锁外；内容列写回在 per-project 锁内串行化（ISSUE #3850）。
   * 指纹按本次规划所依据的剧本快照记录（与生成输入一致）。 */
  const digest = scriptDigestOf(row.scriptMarkdown);
  await withProductionContentLock(projectId, async () => {
    await writeAiContentPatch({
      userId,
      projectId,
      run,
      patch: {
        shots,
        ...(resolvedScenes.derived ? { scenes } : {}),
      },
      reason: "run.plan_storyboard：AI 规划分镜",
    });
  });
  // 记下「这次分镜是按哪版剧本拆的」：之后剧本变（AI 改写定稿 / 人手改）→
  // 规划器按指纹差把分镜重新纳入（#2478 ④ 的分镜联动）。
  const durationReadout = storyboardDurationReadout(shots, targetDurationSec);
  const blockingDuration = repairableStoryboardIssues(
    storyboardQualityOf({
      characters: row.characters,
      scenes,
      shots,
      targetDurationSec,
    }),
  ).find((issue) => issue.kind === "duration-scale" && issue.severity === "blocking");
  if (blockingDuration) {
    return {
      ok: false,
      error: `分镜总时长偏离目标过大，已暂停等待评审：${blockingDuration.message}${replanNote}${planNotice === "" ? "" : `；${planNotice}`}`,
      run: { ...run, storyboardScriptDigest: digest },
    };
  }
  return {
    ok: true,
    summary: `已规划 ${shots.length} 个镜头${durationReadout === null ? "" : `；${durationReadout.message}`}${replanNote}${planNotice === "" ? "" : `；${planNotice}`}`,
    run: { ...run, storyboardScriptDigest: digest },
  };
}

/**
 * 剧本评审执行器（FR-QA-07 ④ · #2478）：`reviewScript` 出判定并落库 `production.scriptReview`（含轮次历史），按「pass 且维度均分达线」判达标。
 * 达标或达 `REVIEW_MAX_RETRY` 上限 → 写剧本指纹快照收口（规划器不再纳入；达上限保留当前结果，与镜头评审同口径）；不达标且未达上限 → `scriptRevisionPending=true`、下一步 `revise_script`。
 * 改写后指纹变 → 重回待评审，直到达标或封顶；每轮判定与分数已落库，曲线可回看。
 */
export async function execReviewScript(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<ExecResult> {
  let outcome;
  try {
    outcome = await reviewScript(userId, projectId);
  } catch (error: unknown) {
    return { ok: false, error: errorMessage(error, "剧本评审失败") };
  }
  const attempts = run.scriptReviewAttempts + 1;
  const policy = await resolveRunStagePolicy(run, "review", { projectId });
  const scoreThreshold = policy.reviewThreshold ?? SCRIPT_REVIEW_SCORE_THRESHOLD;
  const maxRetry = policy.maxRetry ?? REVIEW_MAX_RETRY;
  const mean = reviewScoreMean(outcome.verdict);
  const qualified = outcome.verdict.pass && (mean === null || mean >= scoreThreshold);
  // 「均分 X.X」是给人读的：数字精度格式化走唯一出口（P50），缺值占位走
  // displayValue（P8）—— 都是「这组判据只有一份口径」的收口。
  const meanText = mean === null ? "未评分" : `均分 ${displayValue(fixed(mean, 1))}`;
  // 收口（达标或封顶）→ 写指纹快照；未收口 → 挂「待改写」，改完剧本变会再回评审。
  const settle = {
    scriptReviewAttempts: attempts,
    scriptRevisionPending: false,
    scriptReviewDigest: scriptDigestOf(row.scriptMarkdown),
  };
  if (qualified) {
    return {
      ok: true,
      summary: `剧本评审通过（${meanText}）`,
      run: { ...run, ...settle },
    };
  }
  if (attempts > maxRetry) {
    return {
      ok: true,
      summary: `剧本评审未达标（${meanText}），已达改写上限、保留当前版本`,
      run: { ...run, ...settle },
    };
  }
  return {
    ok: true,
    summary: `剧本评审未达标（${meanText}）→ 按低分维度定向改写（第 ${attempts}/${maxRetry} 轮）`,
    run: {
      ...run,
      scriptReviewAttempts: attempts,
      scriptRevisionPending: true,
    },
  };
}

/**
 * 剧本定向改写执行器（#2478 ④）：`reviseScript` 消费上一轮评审的低分维度产出新剧本
 * （旧版留档 `scriptReview.revisions`），写 `scriptRevisionPending=false` —— 改写后
 * 剧本指纹已变，下一 tick 规划器自动回到 `review_script` 复评，有界循环由此闭合。
 */
export async function execReviseScript(
  userId: string,
  projectId: string,
  run: ProductionRun,
): Promise<ExecResult> {
  let md: string;
  try {
    md = await reviseScript(userId, projectId, { run });
  } catch (error: unknown) {
    return { ok: false, error: errorMessage(error, "剧本定向改写失败") };
  }
  return {
    ok: true,
    summary: `已按评审意见改写剧本（${md.length} 字，旧版已留档）`,
    run: { ...run, scriptRevisionPending: false },
  };
}
