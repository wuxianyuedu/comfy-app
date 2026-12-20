import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createId } from "@paralleldrive/cuid2";
import { db } from "~/lib/db";
import { authedProcedure } from "~/server/api/trpc";
import { assetRepository, taskRepository } from "~/lib/core/repository";
import { firstRowRequired } from "~/lib/core/repository-row";
import {
  copyIntoAssetStore,
  removeAssetStoreDir,
  writeBufferIntoAssetStore,
} from "~/lib/media/asset-store";
import { extForMime } from "~/lib/media/mime-ext";
import { readBoundedBuffer } from "~/lib/network/read-bounded-buffer";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { isHttpUrl } from "~/lib/url-scheme";
import {
  assetMediaTypeOf,
  assetNameOf,
  categorySchema,
  scopeSchema,
  sourceKeyOf,
  remoteImageExtension,
  REMOTE_IMAGE_MAX_BYTES,
  UPLOAD_DATA_URL_MAX_CHARS,
} from "./asset-shared";

export const assetCreateProcedures = {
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
      /* 查重 → 复制 → 插行收进一个 immediate 事务（相关记录）：SQLite 单写者拿锁后
       * 串行化这段，重复点击的两次请求不会再各自「先查后写」穿透，落两行两份文件。
       * 文件不在事务里，失败时按已复制的 id 逐个清理，避免留下孤儿目录。 */
      const writtenAssetIds: Array<string> = [];
      let summary: { created: number; duplicated: number };
      try {
        summary = await db.transaction(
          async (tx) => {
            let created = 0;
            let duplicated = 0;
            for (const [index, image] of task.images.entries()) {
              const id = createId();
              const name = assetNameOf(task.prompt, task.workflowName, index, total);
              const projectId = input.scope === "project" ? (input.projectId ?? null) : null;
              /* 同一目录（分类 + 归属）里已收过这张产物时跳过（相关记录）：
                 查重放在复制之前，重复加入不再产生多余的资产文件。 */
              // oxlint-disable-next-line no-await-in-loop -- 与下面的串行链同一条
              const isDuplicate = await assetRepository.findDuplicate(
                {
                  userId: ctx.user.id,
                  sourceTaskId: task.id,
                  name,
                  category: input.category,
                  scope: input.scope,
                  projectId,
                },
                tx,
              );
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
              writtenAssetIds.push(id);
              // oxlint-disable-next-line no-await-in-loop -- 与上面的复制同一条串行链
              const rows = await assetRepository.createMany(
                [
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
                ],
                tx,
              );
              firstRowRequired(rows, "资产入库");
              created += 1;
            }
            return { created, duplicated };
          },
          { behavior: "immediate" },
        );
      } catch (error) {
        /* 事务回滚了库行，但已复制的文件不会跟着回滚 —— 逐个清理，回收失败不盖原始错误。 */
        for (const id of writtenAssetIds) {
          // oxlint-disable-next-line no-await-in-loop -- 回滚清理必须逐个等待，失败被 catch 吞掉
          await removeAssetStoreDir(id).catch(() => undefined);
        }
        throw error;
      }
      const { created, duplicated } = summary;
      if (created === 0 && duplicated === 0) {
        /* 一张都没收进来且也不是重复（全是复制失败）——这才是真的入库失败；
           「全部重复」是正常结论，由 created/duplicated 如实回报（见下）。 */
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "资产入库失败" });
      }
      return { created, skipped: total - created - duplicated, duplicated };
    }),
  /**
   * 从资产库空态 / 工具栏直接上传本地文件（相关记录）：只收图片，客户端把文件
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
      /* 同一份上传重复点击：先查来源键，命中既有行就直接返回，不再落第二份文件（相关记录）。 */
      const sourceKey = sourceKeyOf(input.fileName, buffer);
      const projectId = input.scope === "project" ? (input.projectId ?? null) : null;
      const duplicate = await assetRepository.findBySourceKey({
        category: input.category,
        projectId,
        scope: input.scope,
        sourceKey,
        userId: ctx.user.id,
      });
      if (duplicate !== null) {
        return { created: 0, duplicated: 1, skipped: 0 };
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
          params: { sourceKey },
          projectId,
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
   * 从调研页（脸库 / 风格库）的远端生图结果入库（相关记录）。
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
      /* 限流读 + 超限取消（相关记录）：不再先整包 arrayBuffer 再判 20MB。 */
      let buffer: Buffer;
      try {
        buffer = await readBoundedBuffer(res, REMOTE_IMAGE_MAX_BYTES, "远端图片大小不合法");
      } catch {
        throw new TRPCError({ code: "BAD_REQUEST", message: "远端图片大小不合法" });
      }
      if (buffer.byteLength === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "远端图片大小不合法" });
      }
      /* 同一张远端图重复点击：按来源键查重，命中既有行就不再落第二份文件（相关记录）。 */
      const sourceKey = sourceKeyOf(input.sourceUrl, buffer);
      const projectId = input.scope === "project" ? (input.projectId ?? null) : null;
      const duplicate = await assetRepository.findBySourceKey({
        category: input.category,
        projectId,
        scope: input.scope,
        sourceKey,
        userId: ctx.user.id,
      });
      if (duplicate !== null) {
        return { created: 0, duplicated: 1, skipped: 0 };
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
          params: { ...input.params, sourceKey },
          projectId,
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
};
