/**
 * `character-library.ts` — 角色库路由（ISSUE #5009）：跨项目的二次元角色档案池。
 *
 * 能力：列表（关键词 + 标签 AND 过滤 + 状态过滤 + 标签分面 + 状态角标）、
 * 详情、生成历史（候选逐条回查任务信息）、手工增改删（标签随描述自动重提、
 * 候选立绘逐张删除）、预置批量入库（组合式生成器，幂等）、批量生图（走工作流库
 * 工作流 + 既有任务队列，逐角色一个任务）、生成结果对账回写（产物复制进角色
 * 自有目录，与任务生命周期解耦）。
 * @module server/routers/character-library — 角色库 tRPC 路由
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createId } from "@paralleldrive/cuid2";

import { asRecord } from "~/lib/is-record";
import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import {
  characterProfileRepository,
  taskRepository,
  workflowModelTagRepository,
} from "~/lib/core/repository";
import { extractCharacterTags } from "~/lib/character/tag-extract";
import {
  generateCharacterRoster,
  ROSTER_COUNT_MAX,
  ROSTER_COUNT_MIN,
} from "~/lib/character/roster-seed";
import { removeCharacterPortrait, removeCharacterStoreDir } from "~/lib/character/character-store";
import { CHARACTER_PROFILE_SOURCES } from "~/server/db/schema-character";
import { uniqueConflict } from "./unique-conflict";

import {
  MAX_LIBRARY_SIZE,
  MAX_PORTRAIT_CANDIDATES,
  normalizePortraits,
  normalizeTags,
  statusSchema,
} from "./character-library-helpers";
import type { PortraitHistoryEntry } from "./character-library-helpers";
import { characterLibraryGenerationProcedures } from "./character-library-generation";

export const characterLibraryRouter = createTRPCRouter({
  ...characterLibraryGenerationProcedures,
  /**
   * 列表：关键词（名字 / 原型 / 描述）+ 标签（AND）+ 状态过滤；
   * 一并带回标签分面（当前过滤条件下每个标签的命中数）与状态角标。
   */
  list: authedProcedure
    .input(
      z
        .object({
          q: z.string().optional(),
          status: statusSchema,
          tags: z.array(z.string().min(1)).max(12).optional(),
          take: z.number().int().min(1).max(500).optional().default(120),
          skip: z.number().int().min(0).optional().default(0),
        })
        .default({ status: "all", take: 120, skip: 0 }),
    )
    .query(async ({ ctx, input }) => {
      const filter = {
        userId: ctx.user.id,
        q: input.q,
        status: input.status,
        tags: input.tags,
      };
      const items = await characterProfileRepository.listByUser({
        ...filter,
        take: input.take,
        skip: input.skip,
      });
      const tagFacets = await characterProfileRepository.countByTag(filter);
      const statusCounts = await characterProfileRepository.countByStatus(ctx.user.id);
      return {
        items: items.map((row) => ({
          id: row.id,
          name: row.name,
          archetype: row.archetype,
          gender: row.gender,
          description: row.description,
          tags: normalizeTags(row.tags),
          status: row.status,
          source: row.source,
          /* 单条取消要知道当前生成任务；详情行原本就带这个字段，列表补齐同一形状。 */
          taskId: row.taskId,
          portraitUrl: row.portraitUrl,
          portraitCount: normalizePortraits(row.portraits).length,
          width: row.width,
          height: row.height,
          qualityScore: row.qualityScore,
          qualityIssues: normalizeTags(row.qualityIssues),
          createdAt: row.createdAt,
        })),
        tagFacets,
        statusCounts,
      };
    }),

  /** 详情（含全部候选立绘与生图参数快照）。 */
  detail: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
    }
    return {
      ...row,
      tags: normalizeTags(row.tags),
      portraits: normalizePortraits(row.portraits),
      qualityIssues: normalizeTags(row.qualityIssues),
    };
  }),

  /** 生成历史：候选立绘逐条回查任务信息；查不到 / 不属于当前用户的跳过。 */
  history: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
    }
    const portraits = normalizePortraits(row.portraits)
      .filter((portrait) => portrait.taskId !== undefined)
      .slice(0, MAX_PORTRAIT_CANDIDATES);
    /* 批量窄投影一趟取回（#5149）：此前每个候选各自一次 findByIdWithImages，
     * 把四个 MB 级重列整批反序列化后其实只读十来列。 */
    const taskIds = portraits.flatMap((portrait) =>
      portrait.taskId === undefined ? [] : [portrait.taskId],
    );
    const tasks = await taskRepository.findByIdsWithImages(taskIds);
    const byId = new Map(tasks.map((taskRow) => [taskRow.id, taskRow]));
    const visible = portraits.flatMap((portrait) => {
      const task = portrait.taskId === undefined ? undefined : byId.get(portrait.taskId);
      if (portrait.taskId === undefined || task === undefined || task.userId !== ctx.user.id) {
        return [];
      }
      return [{ portrait: { taskId: portrait.taskId, url: portrait.url }, task }];
    });
    /* 模型名与任务详情同一口径：任务行不存模型，工作流上挂的标签才是权威来源。 */
    const templateIds = [
      ...new Set(
        visible
          .map(({ task }) => {
            const workflowId = asRecord(task.params)?.workflow;
            return typeof workflowId === "string" && workflowId !== "" ? workflowId : null;
          })
          .filter((id): id is string => id !== null),
      ),
    ];
    const tagRows =
      templateIds.length === 0
        ? []
        : await workflowModelTagRepository.getTemplateTagRows(templateIds);
    const modelNameByTemplate = new Map(tagRows.map((tagRow) => [tagRow.templateId, tagRow.name]));
    return visible.map(({ portrait, task }): PortraitHistoryEntry => {
      const workflowId = asRecord(task.params)?.workflow;
      const templateId = typeof workflowId === "string" && workflowId !== "" ? workflowId : null;
      return {
        createdAt: task.createdAt.getTime(),
        error: task.error ?? null,
        imageCount: task.images.length,
        modelName: templateId === null ? null : (modelNameByTemplate.get(templateId) ?? null),
        prompt: task.prompt,
        status: task.status,
        taskId: portrait.taskId,
        url: portrait.url,
        workflowName: task.workflowName,
      };
    });
  }),

  /** 手工创建一个角色（标签从描述自动提取，调用方不必传）。 */
  create: authedProcedure
    .input(
      z.object({
        name: z.string().min(1).max(60),
        archetype: z.string().max(60).optional().default(""),
        gender: z.string().max(20).optional().default(""),
        description: z.string().min(1).max(8000),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const tags = extractCharacterTags(input.description, input.archetype);
      try {
        const rows = await characterProfileRepository.createManyIgnoringConflicts([
          {
            id: createId(),
            userId: ctx.user.id,
            name: input.name,
            archetype: input.archetype,
            gender: input.gender,
            description: input.description,
            tags,
            source: "manual",
          },
        ]);
        const row = rows[0];
        if (row === undefined) {
          /* onConflictDoNothing 吞掉撞名行时 returning 为空 —— 唯一冲突的幂等面。 */
          throw new TRPCError({ code: "CONFLICT", message: "同名角色已存在" });
        }
        return { id: row.id, tags: normalizeTags(row.tags) };
      } catch (error) {
        if (error instanceof TRPCError) {
          throw error;
        }
        throw uniqueConflict(error, [
          {
            columns: ["characterProfile.userId", "characterProfile.name"],
            message: "同名角色已存在",
          },
        ]);
      }
    }),

  /** 更新档案；描述或原型变化时标签自动重提。 */
  update: authedProcedure
    .input(
      z.object({
        id: z.string(),
        name: z.string().min(1).max(60).optional(),
        archetype: z.string().max(60).optional(),
        gender: z.string().max(20).optional(),
        description: z.string().min(1).max(8000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
      }
      const description = input.description ?? row.description;
      const archetype = input.archetype ?? row.archetype;
      const tags =
        input.description === undefined && input.archetype === undefined
          ? undefined
          : extractCharacterTags(description, archetype);
      try {
        const updated = await characterProfileRepository.updateProfileFields(
          input.id,
          ctx.user.id,
          {
            ...(input.name === undefined ? {} : { name: input.name }),
            ...(input.archetype === undefined ? {} : { archetype }),
            ...(input.gender === undefined ? {} : { gender: input.gender }),
            ...(input.description === undefined ? {} : { description }),
            ...(tags === undefined ? {} : { tags }),
          },
        );
        if (updated === null) {
          throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
        }
        return { ok: true, tags: normalizeTags(updated.tags) };
      } catch (error) {
        if (error instanceof TRPCError) {
          throw error;
        }
        throw uniqueConflict(error, [
          {
            columns: ["characterProfile.userId", "characterProfile.name"],
            message: "同名角色已存在",
          },
        ]);
      }
    }),

  /** 删除：库行 + 立绘目录（文件在角色自己的目录里，不影响原任务）。 */
  delete: authedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
    }
    await characterProfileRepository.delete(row.id);
    await removeCharacterStoreDir(row.id).catch(() => undefined);
    return { ok: true };
  }),

  /**
   * 删除选中的候选立绘（只认本角色的候选地址）。删掉当前图时把剩余第一张
   * 提升为新的当前图（没有剩余则为 null）；角色状态保持现状，不强行改写。
   */
  deletePortraits: authedProcedure
    .input(z.object({ id: z.string(), urls: z.array(z.string()).min(1) }))
    .mutation(async ({ ctx, input }) => {
      const row = await characterProfileRepository.findOwned(input.id, ctx.user.id);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "角色不存在" });
      }
      const portraits = normalizePortraits(row.portraits);
      const removedUrls = new Set(input.urls);
      const remaining = portraits.filter((portrait) => !removedUrls.has(portrait.url));
      const removedPortraits = portraits.filter((portrait) => removedUrls.has(portrait.url));
      const currentRemoved = row.portraitUrl !== null && removedUrls.has(row.portraitUrl);
      const nextPortraitUrl = currentRemoved ? (remaining[0]?.url ?? null) : row.portraitUrl;
      /* 先落库再删盘：删盘失败不影响库内状态（下次清理可按地址重试）。 */
      await characterProfileRepository.update(row.id, {
        portraitUrl: nextPortraitUrl,
        portraits: remaining,
      });
      for (const portrait of removedPortraits) {
        // oxlint-disable-next-line no-await-in-loop -- 逐张删盘，彼此独立，落库成功后才动文件
        await removeCharacterPortrait(portrait.url, row.id).catch(() => undefined);
      }
      return { portraitUrl: nextPortraitUrl, removed: removedPortraits.length };
    }),

  /**
   * 预置批量入库：组合式生成器按 (count, seed) 产出角色（含已提取的标签），
   * 批量插入；(userId, name) 撞名按幂等跳过——同种子重跑不产生重复行。
   */
  seed: authedProcedure
    .input(
      z.object({
        count: z.number().int().min(ROSTER_COUNT_MIN).max(ROSTER_COUNT_MAX),
        seed: z.number().int().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const statusCounts = await characterProfileRepository.countByStatus(ctx.user.id);
      const existing = Object.values(statusCounts).reduce((sum, n) => sum + n, 0);
      if (existing >= MAX_LIBRARY_SIZE) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: `角色库已满（上限 ${MAX_LIBRARY_SIZE} 个）`,
        });
      }
      const roster = generateCharacterRoster({
        count: Math.min(input.count, MAX_LIBRARY_SIZE - existing),
        seed: input.seed,
      });
      const created = await characterProfileRepository.createManyIgnoringConflicts(
        roster.map((entry) => ({
          id: createId(),
          userId: ctx.user.id,
          name: entry.name,
          archetype: entry.archetype,
          gender: entry.gender,
          description: entry.description,
          tags: entry.tags,
          source: CHARACTER_PROFILE_SOURCES[0],
        })),
      );
      return { created: created.length, skipped: roster.length - created.length, existing };
    }),
});
