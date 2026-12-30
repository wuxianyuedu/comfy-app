import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { authedProcedure } from "~/server/api/trpc";
import { assetRepository } from "~/lib/core/repository";
import { normalizeFolderPath } from "~/lib/media/asset-folders";
import { toAssetListItem } from "~/lib/media/asset-list-item";
import {
  ASSET_SCOPE_KEYS,
  categorySchema,
  normalizeAssetSubdir,
  requireProjectIdForScope,
} from "./asset-shared";

export const assetListProcedures = {
  /** 列表：归属 / 分类 / 媒体类型 / 关键词 / 目录前缀过滤。目录树角标走 `folderTree`。 */
  list: authedProcedure
    .input(
      z
        .object({
          scope: z
            .enum(["all", ...ASSET_SCOPE_KEYS])
            .optional()
            .default("all"),
          category: z.string().optional().default("all"),
          mediaType: z
            .enum(["all", "image", "video", "audio", "document"])
            .optional()
            .default("all"),
          projectId: z.string().optional(),
          q: z.string().optional(),
          subdirPrefix: z.string().optional(),
          skip: z.number().int().min(0).optional().default(0),
          /* take 上限与服务端同口径：客户端「加载更多」按页扩到 600。 */
          take: z.number().int().min(1).max(600).optional().default(120),
        })
        .default({ scope: "all", category: "all", mediaType: "all", skip: 0, take: 120 }),
    )
    .query(async ({ ctx, input }) => {
      /* 目录前缀必须是规范路径（树上的节点都来自这条口径），异常输入直接拒绝。 */
      let subdirPrefix: string | undefined;
      if (input.subdirPrefix !== undefined && input.subdirPrefix !== "") {
        const normalized = normalizeFolderPath(input.subdirPrefix);
        if (normalized === null) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "目录路径不合法" });
        }
        subdirPrefix = normalized;
      }
      /* scope=project 必须带 projectId：缺项目直接拒绝，不退化成全部项目。 */
      const projectId =
        input.scope === "project"
          ? requireProjectIdForScope("project", input.projectId)
          : input.projectId;
      const baseFilter = {
        userId: ctx.user.id,
        scope: input.scope,
        category: input.category,
        mediaType: input.mediaType,
        projectId,
        q: input.q,
        subdirPrefix,
      };
      const [items, categoryCounts, total] = await Promise.all([
        assetRepository.listByUser({
          ...baseFilter,
          skip: input.skip,
          take: input.take,
        }),
        assetRepository.countByCategory({
          userId: ctx.user.id,
          scope: input.scope,
          mediaType: input.mediaType,
          projectId,
          q: input.q,
        }),
        assetRepository.countByUser(baseFilter),
      ]);
      return {
        /* 行投影在 `asset-list-item.ts`（纯函数、可单测；行数超限时规范给的出口就是抽出去）。 */
        items: items.map(toAssetListItem),
        categories: categoryCounts,
        total,
      };
    }),
  /**
   * 目录树角标：按「分类 × 目录」分组的资产数（一次带回全部维度，客户端建树时
   * 归并出子树计数）。目录本身不落库——树 = 资产 subdir 前缀 ∪ 客户端声明的空目录。
   */
  folderTree: authedProcedure
    .input(
      z
        .object({
          scope: z.enum(ASSET_SCOPE_KEYS).optional().default("public"),
          projectId: z.string().optional(),
          mediaType: z
            .enum(["all", "image", "video", "audio", "document"])
            .optional()
            .default("all"),
          q: z.string().optional(),
        })
        .default({ scope: "public", mediaType: "all" }),
    )
    .query(async ({ ctx, input }) => {
      const projectId = requireProjectIdForScope(input.scope, input.projectId);
      return {
        entries: await assetRepository.countBySubdir({
          userId: ctx.user.id,
          scope: input.scope,
          mediaType: input.mediaType,
          projectId,
          q: input.q,
        }),
      };
    }),
  /**
   * 重命名目录：该分类下落在旧路径及其后代的资产 subdir 前缀整体改写。
   * 只作用于所选归属档（公共 / 项目两棵树互不影响）；项目档必须带 `projectId`
   * 。目标路径已有资产时拒绝
   * （合并两个目录是另一个动作，不该被「重命名」顺带做掉）。
   */
  renameFolder: authedProcedure
    .input(
      z.object({
        scope: z.enum(ASSET_SCOPE_KEYS),
        projectId: z.string().optional(),
        category: categorySchema,
        oldPath: z.string().min(1).max(120),
        newPath: z.string().min(1).max(120),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const oldPath = normalizeFolderPath(input.oldPath);
      const newPath = normalizeFolderPath(input.newPath);
      if (oldPath === null || newPath === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "目录路径不合法" });
      }
      const projectId = requireProjectIdForScope(input.scope, input.projectId);
      if (oldPath === newPath) {
        return { renamed: 0 };
      }
      const occupied = await assetRepository.listByUser({
        userId: ctx.user.id,
        scope: input.scope,
        projectId,
        category: input.category,
        subdirPrefix: newPath,
        take: 1,
      });
      if (occupied.length > 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "目标目录已存在" });
      }
      const renamed = await assetRepository.renameSubdirPrefix({
        userId: ctx.user.id,
        scope: input.scope,
        projectId,
        category: input.category,
        oldPath,
        newPath,
      });
      return { renamed };
    }),
  /** 移动单条资产到目录（`subdir` 缺省 / 空串 = 移回分类根）。 */
  updateSubdir: authedProcedure
    .input(
      z.object({
        id: z.string(),
        subdir: z.string().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await assetRepository.findOwned(input.id, ctx.user.id);
      if (row === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "资产不存在" });
      }
      const subdir = normalizeAssetSubdir(input.subdir);
      const updated = await assetRepository.updateSubdir(row.id, ctx.user.id, subdir);
      if (updated === null) {
        throw new TRPCError({ code: "NOT_FOUND", message: "资产不存在" });
      }
      return { ok: true, subdir: updated.subdir };
    }),
  /** 详情（含完整生成参数——详情弹窗与「按参数重新生成」都读它）。 */
  detail: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const row = await assetRepository.findOwned(input.id, ctx.user.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "资产不存在" });
    }
    return row;
  }),
};
