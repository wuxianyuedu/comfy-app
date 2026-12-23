// run 引擎的**剧本侧执行器**（ISSUE #6455 从 `run-engine.ts` 拆出）：生成剧本 / 角色 /
// 分镜 / 剧本评审 / 剧本返修。每个执行器只做一件事，写回走 `patchContent`。

import { z } from "zod";

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { completeLLM, completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import { buildScriptMarkdownMessages } from "~/lib/llm/prompts";
import { buildShotNegative, buildShotPrompt, type PromptMeta } from "~/lib/workshop/prompt-builder";
import { workshopUid } from "~/lib/workshop/script-parser";
import { matchedCharacters } from "~/lib/workshop/script-parse";
import {
  scriptDigestOf,
  REVIEW_MAX_RETRY,
  SCRIPT_REVIEW_SCORE_THRESHOLD,
  type ProductionRun,
} from "~/lib/production/run-types";
import { reviewScoreMean } from "~/lib/production/review-types";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { fixed } from "~/lib/number-format";
import { displayValue } from "~/lib/display-value";
import { reviewScript, reviseScript } from "~/server/agent/review";
import { errorMessage } from "~/lib/error-message";
import { asRecord } from "~/lib/is-record";
import {
  buildStoryboardScriptMessages,
  normalizeStoryboardShot,
  storyboardShotListSchema,
} from "~/lib/workshop/storyboard-prompt";
import { characterListSchema, type Character, type Shot } from "~/lib/workshop/types";
import type { Production } from "~/server/db/schema";

import { projectMeta, type ExecResult } from "./run-engine-execs-shared";

export async function execScript(
  userId: string,
  projectId: string,
  run: ProductionRun,
  row: Production,
): Promise<ExecResult> {
  const cfg = await getLLMConfig();
  const idea = run.goal.trim() || row.title;
  const md = (await completeLLM(cfg, buildScriptMarkdownMessages(projectMeta(row), idea))).trim();
  if (!md) {
    return { ok: false, error: "模型未返回剧本内容" };
  }
  /* 慢 IO 在锁外；写回内容列在 per-project 锁内串行化（ISSUE #3850），避免与
   * 其他写者（工坊保存/评审/人工裁决/生图回写等）并发覆盖整列。 */
  await withProductionContentLock(projectId, async () => {
    await productionRepository.patchContent(userId, projectId, {
      scriptMarkdown: md,
    });
  });
  return { ok: true, summary: `已生成剧本（${md.length} 字）` };
}

export async function execCharacters(
  userId: string,
  projectId: string,
  row: Production,
): Promise<ExecResult> {
  if (!row.scriptMarkdown.trim()) {
    return { ok: false, error: "剧本为空，无法提取角色" };
  }
  const cfg = await getLLMConfig();
  const briefs = await completeLLMStructured(
    cfg,
    [
      {
        role: "system",
        content:
          '从剧本提取主要角色，输出严格 JSON 数组，元素 {"name":string,"appearance"?:string,"costume"?:string,"personality"?:string}，不要多余文字。',
      },
      { role: "user", content: row.scriptMarkdown.slice(0, 8000) },
    ],
    z.array(
      z.object({
        name: z.string(),
        appearance: z.string().optional(),
        costume: z.string().optional(),
        personality: z.string().optional(),
      }),
    ),
  );
  const created: Array<Character> = briefs
    .filter((c) => c.name.trim() !== "")
    .map((c) => ({
      id: workshopUid("char"),
      name: c.name,
      rev: 0,
      ageGender: "",
      appearance: c.appearance ?? "",
      costume: c.costume ?? "",
      personality: c.personality ?? "",
      temperament: "",
      styleTags: [],
      positivePrompt: "",
      negativePrompt: "",
      params: {},
    }));
  if (created.length === 0) {
    return { ok: false, error: "未从剧本解析出角色" };
  }
  /* 慢 IO 在锁外；内容列写回在 per-project 锁内串行化（ISSUE #3850）。 */
  await withProductionContentLock(projectId, async () => {
    await productionRepository.patchContent(userId, projectId, {
      characters: created,
    });
  });
  return { ok: true, summary: `已提取 ${created.length} 个角色` };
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
  const cfg = await getLLMConfig();
  const meta = projectMeta(row);
  const promptMeta: PromptMeta = {
    ...meta,
    visualBible: run.visualBible || undefined,
    negativeExtra: run.negativeExtra || undefined,
  };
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
  const messages = buildStoryboardScriptMessages(row.scriptMarkdown, knownNames, {
    projectType: meta.type,
    styleName: run.styleSlug || undefined,
  });
  const items = await completeLLMStructured(cfg, messages, storyboardShotListSchema);
  const shots: Array<Shot> = items
    .map((item) => normalizeStoryboardShot(item))
    .filter((it) => it.description !== "")
    .map((it, i) => {
      const names = it.characterNames;
      const linked = matchedCharacters(names, characters);
      const unmatched = names
        .map((n) => n.trim())
        .filter((n) => n !== "" && !linked.some((c) => c.name === n));
      if (unmatched.length > 0) {
        logger.warn(
          `分镜第 ${i + 1} 镜的出场角色名未匹配到角色卡：${[...new Set(unmatched)].join("、")}`,
        );
      }
      const characterIds = linked
        .map((c) => (typeof c.id === "string" ? c.id : ""))
        .filter((id) => id !== "");
      const linkedFull = matchedCharacters(names, fullCharacters);
      const base = {
        id: workshopUid("shot"),
        index: i,
        sceneId: "",
        sceneHeading: it.sceneHeading,
        shotType: it.shotType,
        cameraMove: it.cameraMove,
        description: it.description,
        promptHints: it.promptHints,
        negativeHints: it.negativeHints,
        characterIds,
        prompt: "",
        negativePrompt: "",
        dialogue: it.dialogue || undefined,
        duration: it.durationSec,
        params: {},
        status: "idle" as const,
        rev: 0,
      };
      return {
        ...base,
        prompt: buildShotPrompt(base, undefined, linkedFull, undefined, promptMeta),
        negativePrompt: buildShotNegative(linkedFull, undefined, promptMeta),
      };
    });
  if (shots.length === 0) {
    return { ok: false, error: "未解析出分镜镜头" };
  }
  /* 慢 IO 在锁外；内容列写回在 per-project 锁内串行化（ISSUE #3850）。
   * 指纹按本次规划所依据的剧本快照记录（与生成输入一致）。 */
  const digest = scriptDigestOf(row.scriptMarkdown);
  await withProductionContentLock(projectId, async () => {
    await productionRepository.patchContent(userId, projectId, { shots });
  });
  // 记下「这次分镜是按哪版剧本拆的」：之后剧本变（AI 改写定稿 / 人手改）→
  // 规划器按指纹差把分镜重新纳入（#2478 ④ 的分镜联动）。
  return {
    ok: true,
    summary: `已规划 ${shots.length} 个镜头`,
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
  const mean = reviewScoreMean(outcome.verdict);
  const qualified =
    outcome.verdict.pass && (mean === null || mean >= SCRIPT_REVIEW_SCORE_THRESHOLD);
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
  if (attempts > REVIEW_MAX_RETRY) {
    return {
      ok: true,
      summary: `剧本评审未达标（${meanText}），已达改写上限、保留当前版本`,
      run: { ...run, ...settle },
    };
  }
  return {
    ok: true,
    summary: `剧本评审未达标（${meanText}）→ 按低分维度定向改写（第 ${attempts}/${REVIEW_MAX_RETRY} 轮）`,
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
    md = await reviseScript(userId, projectId);
  } catch (error: unknown) {
    return { ok: false, error: errorMessage(error, "剧本定向改写失败") };
  }
  return {
    ok: true,
    summary: `已按评审意见改写剧本（${md.length} 字，旧版已留档）`,
    run: { ...run, scriptRevisionPending: false },
  };
}
