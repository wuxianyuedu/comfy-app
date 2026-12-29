/**
 * `character-library-helpers.ts` — 角色库路由的**共用件**（#6444 从 `character-library.ts` 拆出）。
 *
 * 容量上限常量、标签 / 候选立绘归一、状态枚举 schema、工作流能力探针与
 * 批量入队链。被路由的多个 procedure 共用，方向单一（只被路由层读）。
 */
import { z } from "zod";

import { isRecord } from "~/lib/is-record";
import { runWithConcurrency } from "~/lib/async/async-pool";
import { characterProfileRepository, taskRepository } from "~/lib/core/repository";
import { buildEncapsulatedInputs } from "~/lib/workshop/workflow-encapsulation";
import { buildPortraitPrompts } from "~/lib/character/portrait-prompt";
import { buildWorkflowRunParams } from "~/lib/workshop/workflow-run.server";
import type { prepareWorkflowRun } from "~/lib/workshop/workflow-run.server";
import { resolveExecutorClaim } from "~/lib/comfyui/executor-mode";
import { kickQueue } from "~/lib/comfyui/executor-continuation";
import { CHARACTER_PROFILE_STATUSES } from "~/server/db/schema-character";

export const MAX_LIBRARY_SIZE = 2000;

/** 单角色候选立绘上限（同工坊定妆照口径：超出丢最旧）。 */
export const MAX_PORTRAIT_CANDIDATES = 12;

/** 单角色单批生图上限：一次入队太多会长时间占满队列，分批点几次更可控。 */
export const MAX_ENQUEUE_PER_CALL = 200;

/** 批内并发宽度：与工坊批量派发同一档（2），SQLite 单连接下留一条在途即可，
 *  再多只是把微任务挤在一起，并不会让单写者更快（#5199 实测）。 */
export const BATCH_CONCURRENCY = 2;

/** json 列回读是 unknown：标签只认非空字符串数组。 */
export function normalizeTags(raw: unknown): Array<string> {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((tag): tag is string => typeof tag === "string" && tag !== "");
}

/** 候选立绘归一化：只认带 url 的对象，坏形状剔除（与工坊定妆照同思路）。 */
export function normalizePortraits(
  raw: unknown,
): Array<{ createdAt: number; taskId?: string; url: string }> {
  if (!Array.isArray(raw)) {
    return [];
  }
  const out: Array<{ createdAt: number; taskId?: string; url: string }> = [];
  for (const entry of raw) {
    if (!isRecord(entry)) {
      continue;
    }
    const url = entry["url"];
    if (typeof url !== "string" || url === "") {
      continue;
    }
    out.push({
      url,
      createdAt: typeof entry["createdAt"] === "number" ? entry["createdAt"] : 0,
      ...(typeof entry["taskId"] === "string" ? { taskId: entry["taskId"] } : {}),
    });
  }
  return out;
}

export const statusSchema = z.enum(["all", ...CHARACTER_PROFILE_STATUSES]).default("all");

export type WorkflowRunContext = NonNullable<Awaited<ReturnType<typeof prepareWorkflowRun>>>;

/** 单条候选立绘对应的任务信息（历史面板的只读投影）。 */
export type PortraitHistoryEntry = {
  createdAt: number;
  error: string | null;
  imageCount: number;
  modelName: string | null;
  prompt: string | null;
  status: string | null;
  taskId: string;
  url: string;
  workflowName: string | null;
};

/**
 * 探针：这条工作流到底接不接负向提示词。
 *
 * 用同一份封装纯函数做一次假提交，只看 `resolved.negative` 有没有落点——
 * 落点只认作者连的线，没有线就没有落点（与真正下发时的判据同源，不另立一套
 * 模型元数据表）。探针的 workflowInputs 是假值，直接丢弃。
 */
function workflowSupportsNegative(runCtx: WorkflowRunContext): boolean {
  const { resolved } = buildEncapsulatedInputs({
    contractIds: runCtx.contractIds,
    io: runCtx.io,
    mode: runCtx.mode,
    paramMap: runCtx.tpl.paramMap,
    table: runCtx.sizeTable,
    values: { negativePrompt: "__probe__", prompt: "__probe__" },
  });
  return typeof resolved["negative"] === "string" && resolved["negative"] !== "";
}

/** 逐个角色入队生图任务（批量生图与「重生成有问题的立绘」共用的同一条链）。 */
export async function enqueueCharacters(
  characters: Array<{
    archetype: string;
    description: string;
    id: string;
    name: string;
  }>,
  runCtx: WorkflowRunContext,
  userId: string,
): Promise<number> {
  const executorClaim = resolveExecutorClaim();
  /* 一批只用同一条工作流，能力探针在循环外判一次（避免逐角色重复封装）。 */
  const supportsNegative = workflowSupportsNegative(runCtx);
  let enqueued = 0;
  /* 批次内角色互不依赖，用有界并发池派发（#5199）：单角色内仍是先 createQueued
   * 再 markGenerating 的顺序依赖，池只把不同角色错开。SQLite 单连接是同步驱动，
   * 有界宽度避免几十条同时抢锁；一条失败即短路，已入队的先落地，不会留下
   * 「建了任务没标记生成中」的孤儿（那段留在同一个 worker 的先后两步里）。 */
  await runWithConcurrency(characters, BATCH_CONCURRENCY, async (character) => {
    const { prompt, negativePrompt } = buildPortraitPrompts(
      {
        name: character.name,
        archetype: character.archetype,
        description: character.description,
      },
      supportsNegative,
    );
    const params = buildWorkflowRunParams(runCtx, {
      prompt,
      ...(negativePrompt === null ? {} : { negativePrompt }),
      /* 尺寸不传：工作流（如 minimax h3）的 aspect_ratio 是枚举口
       * （「3:4 (Portrait Standard)」这类带说明的标签），按场景表折算的
       * 宽高 / 比例值落不进枚举，会在执行前校验被打回。角色立绘直接用
       * 工作流作者烘在图里的默认档。 */
    });
    const task = await taskRepository.createQueued({
      userId,
      type: runCtx.tpl.taskType,
      prompt,
      ...(negativePrompt === null ? {} : { negativePrompt }),
      params,
      workflowName: runCtx.tpl.name,
      projectId: null,
      shotId: null,
      claimedBy: executorClaim,
      execPayload: runCtx.tpl.rawJson,
      parentId: null,
    });
    await characterProfileRepository.markGenerating(character.id, userId, task.id, params);
    enqueued += 1;
  });
  if (enqueued > 0) {
    kickQueue();
  }
  return enqueued;
}
