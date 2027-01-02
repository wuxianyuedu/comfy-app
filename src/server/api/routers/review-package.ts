/* sequential-await: 逐条读取本机产物并逐个写回人工裁决，单条失败也继续后面的条目 */
/**
 * FR-TM-02 本机形态内先行能力：评审包导出 / 导入意见与项目打包。
 *
 * 导入意见不新造裁决写入口：逐条转调 `run` 路由既有的 `setHumanVerdict` /
 * `setHumanRating` / `setScriptHumanVerdict`（人工裁决与人工评分的唯一写入通道）。
 * 项目包导入先经 `asset-store` 写入内容寻址 CAS（同内容幂等复用），再新建项目 id
 * 并把引用改写为 CAS 逻辑地址；不覆盖原项目、不覆盖原产物、不因失败删除共享 blob。
 */
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createCallerFactory, createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { runRouter } from "~/server/api/routers/run";
import { missingProductionError } from "./run-parts";
import { applyReviewImportPlan, type ImportErrorRecord } from "./review-package-import";
import { projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { logger } from "~/lib/core/logger";
import { writeBufferIntoAssetStore } from "~/lib/media/asset-store";
import { artifactDiskPath } from "~/lib/media/output-paths";
import {
  collectArtifactUrls,
  normalizeReviewCharacters,
  normalizeReviewShots,
  reviewProjectFingerprint,
  rewriteArtifactUrls,
} from "~/lib/review-package/review-doc";
import { collectReviewImportPlan, parseReviewYaml } from "~/lib/review-package/review-yaml";
import {
  projectPackageFileName,
  buildProjectPackage,
  buildImportAssetPlan,
  parseProjectPackage,
  pickProductionSnapshot,
} from "~/lib/review-package/project-package";
import { readTextEntry, readZip } from "~/lib/review-package/zip";
import { buildReviewPackageForProject } from "~/server/review-package/build-review-package";
import {
  auditPermissionDenied,
  createStorageAuthzContext,
  enforceArtifactAccess,
  StorageAccessDeniedError,
} from "~/server/lib/storage-authz";

const MAX_PACKAGE_BASE64 = 100_000_000;

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: "BAD_REQUEST", message });
}

/** 读一份本机产物字节；地址不是产物 / 文件不存在返回 null（调用方记入 missingAssets）。 */
async function readArtifactBytes(url: string): Promise<Uint8Array | null> {
  const abs = artifactDiskPath(url);
  if (abs === null) {
    return null;
  }
  try {
    const buffer = await readFile(abs);
    return new Uint8Array(buffer);
  } catch (error) {
    logger.warn(
      { url, error: error instanceof Error ? error.message : String(error) },
      "review_package_artifact_unreadable",
    );
    return null;
  }
}

async function readAssetMap(urls: ReadonlyArray<string>): Promise<Map<string, Uint8Array>> {
  const map = new Map<string, Uint8Array>();
  for (const url of urls) {
    const bytes = await readArtifactBytes(url);
    if (bytes !== null) {
      map.set(url, bytes);
    }
  }
  return map;
}

function decodePackageBase64(value: string): Uint8Array {
  try {
    return new Uint8Array(Buffer.from(value, "base64"));
  } catch {
    throw badRequest("压缩包不是有效的 base64");
  }
}

async function openZipOrThrow(base64: string): Promise<Map<string, Uint8Array>> {
  try {
    return await readZip(decodePackageBase64(base64));
  } catch (error) {
    throw badRequest(error instanceof Error ? error.message : "无法读取压缩包");
  }
}

export const reviewPackageRouter = createTRPCRouter({
  /** 导出一集 / 一个项目的评审包 zip（script.md / shots.csv / frames / characters / review.yaml）。 */
  exportReviewPackage: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      let result: Awaited<ReturnType<typeof buildReviewPackageForProject>>;
      try {
        result = await buildReviewPackageForProject(ctx.user.id, input.projectId, {
          auditPath: "/reviewPackage.exportReviewPackage",
          headers: ctx.headers,
          requiredAction: "edit",
        });
      } catch (error) {
        if (error instanceof StorageAccessDeniedError) {
          throw new TRPCError({ code: "FORBIDDEN", message: "当前角色无权导出该项目" });
        }
        throw error;
      }
      if (!result) {
        throw missingProductionError();
      }
      return {
        fileName: result.fileName,
        mimeType: "application/zip",
        base64: Buffer.from(result.zip).toString("base64"),
        size: result.size,
        missingAssets: result.missingAssets,
        summary: result.summary,
      };
    }),

  /** 导入 `review.yaml` 里填写的意见：逐条转调 run 路由既有裁决 / 评分写入通道。 */
  importReviewPackage: authedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        zipBase64: z.string().min(1).max(MAX_PACKAGE_BASE64),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await productionRepository.getByProjectId(input.projectId);
      if (!row) {
        throw missingProductionError();
      }
      const files = await openZipOrThrow(input.zipBase64);
      const reviewText = readTextEntry(files, "review.yaml");
      if (reviewText === null) {
        throw badRequest("评审包缺少 review.yaml");
      }
      let doc: ReturnType<typeof parseReviewYaml>;
      try {
        doc = parseReviewYaml(reviewText);
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "review.yaml 无法解析");
      }
      if (doc.projectId !== input.projectId) {
        throw badRequest(`评审包属于项目 ${doc.projectId}，与当前项目不一致`);
      }
      const scriptMarkdown = typeof row.scriptMarkdown === "string" ? row.scriptMarkdown : "";
      const shots = normalizeReviewShots(row.shots);
      const characters = normalizeReviewCharacters(row.characters);
      const currentFingerprint = reviewProjectFingerprint({
        projectId: input.projectId,
        scriptMarkdown,
        shots,
        characters,
      });
      const stale = currentFingerprint !== doc.fingerprint;
      const warning = stale ? "意见对应的是旧版（项目指纹已变化），请核对后再采用" : null;
      const plan = collectReviewImportPlan(doc);
      const notes = [...plan.notes];
      const errors: Array<ImportErrorRecord> = [];
      const run = createCallerFactory(runRouter)(ctx);
      const applied = await applyReviewImportPlan({
        errors,
        notes,
        plan,
        projectId: input.projectId,
        run,
      });
      return { applied, stale, warning, notes, errors };
    }),

  /** 导出整个项目包：画布项目 + 生产数据 + 引用到的产物目录 + manifest。 */
  exportProjectPackage: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const projectRow = await projectRepository.findById(input.projectId);
      if (!projectRow) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const authorizer = await createStorageAuthzContext(ctx.user.id);
      const projectAccess = authorizer.checkProject(input.projectId, "edit", "project");
      if (!projectAccess.allowed) {
        await auditPermissionDenied({
          action: "edit",
          headers: ctx.headers,
          objectId: input.projectId,
          objectType: "project",
          path: "/reviewPackage.exportProjectPackage",
          projectId: input.projectId,
          reason: projectAccess.reason,
          role: projectAccess.role,
          userId: ctx.user.id,
        });
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const productionRow = await productionRepository.getByProjectId(input.projectId);
      const project = {
        name: projectRow.name,
        nodes: projectRow.nodes,
        edges: projectRow.edges,
      };
      const production = pickProductionSnapshot(productionRow);
      const urls = collectArtifactUrls({ project, production });
      try {
        for (const url of urls) {
          await enforceArtifactAccess({
            auditPath: "/reviewPackage.exportProjectPackage",
            authorizer,
            headers: ctx.headers,
            target: { projectId: input.projectId },
            url,
            userId: ctx.user.id,
          });
        }
      } catch (error) {
        if (error instanceof StorageAccessDeniedError) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "项目包包含当前角色无权访问的跨系列产物",
          });
        }
        throw error;
      }
      const assetBytes = await readAssetMap(urls);
      const result = buildProjectPackage({
        assetBytes,
        exportedAt: new Date().toISOString(),
        production,
        project,
        projectId: input.projectId,
      });
      return {
        fileName: projectPackageFileName(input.projectId),
        mimeType: "application/zip",
        base64: Buffer.from(result.zip).toString("base64"),
        size: result.zip.length,
        assets: result.manifest.assets.length,
        missingAssets: result.missingAssets,
      };
    }),

  /** 导入项目包：新建独立项目 id，资产入 CAS 并改写引用，原项目与原产物不动。 */
  importProjectPackage: authedProcedure
    .input(z.object({ zipBase64: z.string().min(1).max(MAX_PACKAGE_BASE64) }))
    .mutation(async ({ ctx, input }) => {
      const files = await openZipOrThrow(input.zipBase64);
      let parsed: ReturnType<typeof parseProjectPackage>;
      try {
        parsed = parseProjectPackage(files);
      } catch (error) {
        throw badRequest(error instanceof Error ? error.message : "项目包无法解析");
      }
      const authorizer = await createStorageAuthzContext(ctx.user.id);
      const sourceAccess = authorizer.checkProject(parsed.manifest.projectId);
      if (sourceAccess.exists && !sourceAccess.allowed) {
        await auditPermissionDenied({
          action: "view",
          headers: ctx.headers,
          objectId: parsed.manifest.projectId,
          objectType: "project",
          path: "/reviewPackage.importProjectPackage",
          projectId: parsed.manifest.projectId,
          reason: sourceAccess.reason,
          role: sourceAccess.role,
          userId: ctx.user.id,
        });
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "当前角色无权导入该项目的项目包",
        });
      }
      try {
        for (const entry of parsed.manifest.assets) {
          await enforceArtifactAccess({
            auditPath: "/reviewPackage.importProjectPackage",
            authorizer,
            headers: ctx.headers,
            url: entry.url,
            userId: ctx.user.id,
          });
        }
      } catch (error) {
        if (error instanceof StorageAccessDeniedError) {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "项目包包含当前角色无权访问的跨系列产物",
          });
        }
        throw error;
      }
      const newProjectId = `proj_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
      const plan = buildImportAssetPlan({
        assets: parsed.manifest.assets,
        newProjectId,
      });
      const mapping = new Map<string, string>();
      try {
        for (const item of plan) {
          const bytes = parsed.assets.get(item.path);
          if (bytes === undefined) {
            throw badRequest(`项目包缺少资产：${item.path}`);
          }
          const storedUrl = await writeBufferIntoAssetStore(bytes);
          if (storedUrl !== item.newUrl) {
            throw new TRPCError({
              code: "INTERNAL_SERVER_ERROR",
              message: `CAS 入库地址与清单哈希不一致：${item.path}`,
            });
          }
          mapping.set(item.oldUrl, storedUrl);
        }
        const nodes = rewriteArtifactUrls(parsed.project.nodes, mapping);
        const edges = rewriteArtifactUrls(parsed.project.edges, mapping);
        const production = pickProductionSnapshot(rewriteArtifactUrls(parsed.production, mapping));
        await projectRepository.upsertForUser(ctx.user.id, {
          id: newProjectId,
          name: parsed.project.name,
          nodes,
          edges,
        });
        await productionRepository.upsertForUser(ctx.user.id, {
          ...production,
          id: newProjectId,
        });
      } catch (error) {
        if (error instanceof TRPCError) {
          throw error;
        }
        logger.warn(
          { error: error instanceof Error ? error.message : String(error) },
          "project_package_import_failed",
        );
        throw error;
      }
      return {
        projectId: newProjectId,
        name: parsed.project.name,
        assetsWritten: plan.length,
        missingAssets: parsed.manifest.missingAssets,
        warnings:
          parsed.manifest.missingAssets.length > 0
            ? ["导出时部分产物缺失，未打进包内（见 missingAssets）"]
            : [],
      };
    }),
});
