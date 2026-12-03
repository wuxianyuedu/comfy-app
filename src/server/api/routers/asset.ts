/**
 * `asset.ts` — 资产库路由（ISSUE #4868）：跨项目沉淀生成产物，
 * 公共 / 项目两档归属 + 八个分类，入库即保存完整生成参数快照。
 * 目录树（#4943）：列表支持按目录前缀过滤，另带目录计数 / 重命名目录 / 移动资产三个目录操作。
 * @module server/routers/asset — 资产库 tRPC 路由
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createId } from "@paralleldrive/cuid2";

import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { assetRepository, taskRepository } from "~/lib/core/repository";
import { firstRowRequired } from "~/lib/core/repository-row";
import {
  copyIntoAssetStore,
  removeAssetStoreDir,
  writeBufferIntoAssetStore,
} from "~/lib/media/asset-store";
import { kindOf } from "~/lib/media/media-kind";
import { extForMime } from "~/lib/media/mime-ext";
import { normalizeFolderPath } from "~/lib/media/asset-folders";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { isHttpUrl } from "~/lib/url-scheme";

/** 资产分类键（展示名映射在 `asset-categories.ts`，这里只认键）。 */
export const ASSET_CATEGORY_KEYS = [
  "reference",
  "scene",
  "storyboard",
  "style",
  "character",
  "effect",
  "document",
  "music",
] as const;

/** 归属两档。 */
export const ASSET_SCOPE_KEYS = ["public", "project"] as const;

const categorySchema = z.enum(ASSET_CATEGORY_KEYS);
const scopeSchema = z.enum(ASSET_SCOPE_KEYS);

/** 产物 → 资产媒体类型：扩展名判据（`kindOf`）优先，其余按文档收口。 */
function assetMediaTypeOf(path: string): "image" | "video" | "audio" | "document" {
  const kind = kindOf(path);
  if (kind === "image" || kind === "video" || kind === "audio") {
    return kind;
  }
  return "document";
}

/** 资产名：提示词前 24 字符优先，退回工作流名，再退「未命名资产」。 */
function assetNameOf(prompt: string | null, workflowName: string, index: number, total: number) {
  const base = (prompt ?? "").replaceAll(/\s+/g, " ").trim().slice(0, 24);
  if (base !== "") {
    return total > 1 ? `${base} · ${index + 1}` : base;
  }
  return workflowName === "" ? `未命名资产 · ${index + 1}` : `${workflowName} · ${index + 1}`;
}

/** 远端图片 content-type → 落盘扩展名（映射走 mime-ext 唯一出口，不另写第二张表）。 */
function remoteImageExtension(contentType: string): string {
  return extForMime(contentType) ?? "png";
}

/** 远端生图结果的最大可接受体积（20MB；防止把超大外链拉进本机）。 */
const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

/** 上传 data URL 的字符上限：20MB 二进制按 base64 约 27.96MB 字符，留一点余量。 */
const UPLOAD_DATA_URL_MAX_CHARS = 28 * 1024 * 1024;

export const assetRouter = createTRPCRouter({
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
          take: z.number().int().min(1).max(200).optional().default(120),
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
      const items = await assetRepository.listByUser({
        userId: ctx.user.id,
        scope: input.scope,
        category: input.category,
        mediaType: input.mediaType,
        projectId: input.projectId,
        q: input.q,
        subdirPrefix,
        skip: input.skip,
        take: input.take,
      });
      const categoryCounts = await assetRepository.countByCategory({
        userId: ctx.user.id,
        scope: input.scope,
        mediaType: input.mediaType,
        projectId: input.projectId,
        q: input.q,
      });
      return {
        items: items.map((row) => ({
          id: row.id,
          name: row.name,
          mediaType: row.mediaType,
          category: row.category,
          scope: row.scope,
          projectId: row.projectId,
          subdir: row.subdir,
          localPath: row.localPath,
          width: row.width,
          height: row.height,
          prompt: row.prompt,
          createdAt: row.createdAt,
          hasParams: row.params !== null && row.params !== undefined,
        })),
        categories: categoryCounts,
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
      return {
        entries: await assetRepository.countBySubdir({
          userId: ctx.user.id,
          scope: input.scope,
          mediaType: input.mediaType,
          projectId: input.projectId,
          q: input.q,
        }),
      };
    }),

  /**
   * 重命名目录：该分类下落在旧路径及其后代的资产 subdir 前缀整体改写。
   * 只作用于所选归属档（公共 / 项目两棵树互不影响）；目标路径已有资产时拒绝
   * （合并两个目录是另一个动作，不该被「重命名」顺带做掉）。
   */
  renameFolder: authedProcedure
    .input(
      z.object({
        scope: z.enum(ASSET_SCOPE_KEYS),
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
      if (oldPath === newPath) {
        return { renamed: 0 };
      }
      const occupied = await assetRepository.listByUser({
        userId: ctx.user.id,
        scope: input.scope,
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
      let subdir: string | null = null;
      if (input.subdir !== undefined && input.subdir !== "") {
        const normalized = normalizeFolderPath(input.subdir);
        if (normalized === null) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "目录路径不合法" });
        }
        subdir = normalized;
      }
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

  /**
   * 从历史任务入库：该任务的每张产物各成一条资产，产物文件**复制**进
   * `generated/assets/<assetId>/`（与任务生命周期解耦），并随行保存
   * 提交参数快照（`task.params`）与提示词 / 工作流名。
   */
  createFromTask: authedProcedure
    .input(
      z.object({
        taskId: z.string(),
        scope: scopeSchema,
        projectId: z.string().optional(),
        category: categorySchema,
        subdir: z.string().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.scope === "project" && (input.projectId === undefined || input.projectId === "")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "项目资产必须指定所属项目" });
      }
      const task = await taskRepository.findByIdWithImages(input.taskId);
      if (task?.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "任务不存在" });
      }
      if (task.images.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "该任务没有可入库的产物" });
      }
      const total = task.images.length;
      let created = 0;
      let duplicated = 0;
      for (const [index, image] of task.images.entries()) {
        const id = createId();
        const name = assetNameOf(task.prompt, task.workflowName, index, total);
        const projectId = input.scope === "project" ? (input.projectId ?? null) : null;
        /* 同一目录（分类 + 归属）里已收过这张产物时跳过（ISSUE #4937）：
           查重放在复制之前，重复加入不再产生多余的资产文件。 */
        // oxlint-disable-next-line no-await-in-loop -- 与下面的串行链同一条
        const isDuplicate = await assetRepository.findDuplicate({
          userId: ctx.user.id,
          sourceTaskId: task.id,
          name,
          category: input.category,
          scope: input.scope,
          projectId,
        });
        if (isDuplicate) {
          duplicated += 1;
          continue;
        }
        /* 逐张「复制 → 插行」必须串行（oxlint no-await-in-loop 豁免）：复制成功
           才插行，且每张的目录互不相干；SQLite 单写者下并行也不会更快。 */
        // oxlint-disable-next-line no-await-in-loop -- 复制成功才插行，顺序依赖
        const storedUrl = await copyIntoAssetStore(image.localPath, id);
        if (storedUrl === null) {
          /* 单张复制失败不阻断整批：已入库的保留，失败的跳过并计数，
             结果里如实回报（部分成功语义，规范 05 §接口契约）。 */
          continue;
        }
        // oxlint-disable-next-line no-await-in-loop -- 与上面的复制同一条串行链
        const rows = await assetRepository.createMany([
          {
            userId: ctx.user.id,
            id,
            name,
            mediaType: assetMediaTypeOf(storedUrl),
            category: input.category,
            scope: input.scope,
            projectId,
            subdir: input.subdir ?? null,
            localPath: storedUrl,
            width: image.width,
            height: image.height,
            sourceTaskId: task.id,
            prompt: task.prompt,
            negativePrompt: task.negativePrompt,
            params: task.params,
            workflowName: task.workflowName,
          },
        ]);
        firstRowRequired(rows, "资产入库");
        created += 1;
      }
      if (created === 0 && duplicated === 0) {
        /* 一张都没收进来且也不是重复（全是复制失败）——这才是真的入库失败；
           「全部重复」是正常结论，由 created/duplicated 如实回报（见下）。 */
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "资产入库失败" });
      }
      return { created, skipped: total - created - duplicated, duplicated };
    }),

  /**
   * 从资产库空态 / 工具栏直接上传本地文件（#5810）：只收图片，客户端把文件
   * 读成 data URL 送进来（桌面壳没有 multiplex 上传端点），服务端按与
   * createFromUrl 相同的目录与大小判据落盘。生成参数快照为空（用户不是在
   * 重生成一条任务，而是在补一份参考素材）。
   */
  createFromUpload: authedProcedure
    .input(
      z.object({
        category: categorySchema,
        dataUrl: z.string().max(UPLOAD_DATA_URL_MAX_CHARS),
        fileName: z.string().min(1).max(200),
        projectId: z.string().optional(),
        scope: scopeSchema,
        subdir: z.string().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.scope === "project" && (input.projectId === undefined || input.projectId === "")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "项目资产必须指定所属项目" });
      }
      const match = /^data:(?<mime>image\/[a-z0-9.+-]+);base64,(?<data>[A-Za-z0-9+/=\s]+)$/i.exec(
        input.dataUrl,
      );
      if (match === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "只支持上传图片文件" });
      }
      const contentType = match.groups?.mime ?? "";
      const extension = extForMime(contentType);
      if (extension === null) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "不支持的图片格式" });
      }
      const buffer = Buffer.from(match.groups?.data ?? "", "base64");
      if (buffer.byteLength === 0 || buffer.byteLength > REMOTE_IMAGE_MAX_BYTES) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "图片大小不合法（上限 20 MB）" });
      }
      const id = createId();
      const storedUrl = await writeBufferIntoAssetStore(buffer, id, extension);
      const baseName = input.fileName
        .replace(/\.[^.]+$/, "")
        .trim()
        .slice(0, 120);
      const rows = await assetRepository.createMany([
        {
          category: input.category,
          id,
          localPath: storedUrl,
          mediaType: assetMediaTypeOf(storedUrl),
          name: baseName === "" ? "未命名资产" : baseName,
          negativePrompt: null,
          params: null,
          projectId: input.scope === "project" ? (input.projectId ?? null) : null,
          prompt: null,
          scope: input.scope,
          sourceTaskId: null,
          subdir: input.subdir ?? null,
          userId: ctx.user.id,
          workflowName: null,
        },
      ]);
      firstRowRequired(rows, "资产入库");
      return { created: 1, duplicated: 0, skipped: 0 };
    }),

  /**
   * 从调研页（脸库 / 风格库）的远端生图结果入库（ISSUE #5114）。
   * 远端通道没有任务行与本机产物地址，所以先经 safeFetch 的 SSRF 判据把图片安全下载，
   * 再写进与 createFromTask 相同的 `generated/assets/<assetId>/` 目录；参数快照由
   * 调研页随调用传入（本地通道仍走 createFromTask，由任务行提供完整快照）。
   */
  createFromUrl: authedProcedure
    .input(
      z.object({
        category: categorySchema,
        modelName: z.string().max(120).optional(),
        negativePrompt: z.string().optional(),
        params: z.record(z.string(), z.unknown()).optional(),
        projectId: z.string().optional(),
        prompt: z.string(),
        scope: scopeSchema,
        sourceUrl: z.url().refine(isHttpUrl, { message: "图片地址必须是 http/https" }),
        subdir: z.string().max(120).optional(),
        workflowName: z.string().max(120).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.scope === "project" && (input.projectId === undefined || input.projectId === "")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "项目资产必须指定所属项目" });
      }
      const res = await safeFetch(input.sourceUrl, {
        scenario: "remote-media",
        timeoutMs: 20_000,
      }).catch(() => null);
      if (res === null || !res.ok) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "远端图片读取失败" });
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.toLowerCase().startsWith("image/")) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "远端地址不是图片" });
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength === 0 || buffer.byteLength > REMOTE_IMAGE_MAX_BYTES) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "远端图片大小不合法" });
      }
      const id = createId();
      const storedUrl = await writeBufferIntoAssetStore(
        buffer,
        id,
        remoteImageExtension(contentType),
      );
      const name = assetNameOf(input.prompt, input.workflowName ?? input.modelName ?? "", 0, 1);
      const rows = await assetRepository.createMany([
        {
          category: input.category,
          id,
          localPath: storedUrl,
          mediaType: assetMediaTypeOf(storedUrl),
          name,
          negativePrompt: input.negativePrompt ?? null,
          params: input.params ?? null,
          projectId: input.scope === "project" ? (input.projectId ?? null) : null,
          prompt: input.prompt,
          scope: input.scope,
          sourceTaskId: null,
          subdir: input.subdir ?? null,
          userId: ctx.user.id,
          workflowName: input.workflowName ?? input.modelName ?? null,
        },
      ]);
      firstRowRequired(rows, "资产入库");
      return { created: 1, duplicated: 0, skipped: 0 };
    }),

  /** 删除：库行 + 资产文件目录（文件在资产自己的目录里，不影响原任务）。 */
  delete: authedProcedure.input(z.object({ id: z.string() })).mutation(async ({ ctx, input }) => {
    const row = await assetRepository.findOwned(input.id, ctx.user.id);
    if (row === null) {
      throw new TRPCError({ code: "NOT_FOUND", message: "资产不存在" });
    }
    await assetRepository.delete(row.id);
    await removeAssetStoreDir(row.id).catch(() => undefined);
    return { ok: true };
  }),
});
