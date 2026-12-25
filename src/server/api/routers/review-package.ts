/* sequential-await: 逐条读取本机产物并逐个写回人工裁决，单条失败也继续后面的条目 */
/**
 * FR-TM-02 本机形态内先行能力：评审包导出 / 导入意见与项目打包。
 *
 * 导入意见不新造裁决写入口：逐条转调 `run` 路由既有的 `setHumanVerdict` /
 * `setHumanRating` / `setScriptHumanVerdict`（人工裁决与人工评分的唯一写入通道）。
 * 项目包导入写到新项目 id 名下与独立产物目录，不覆盖原项目、不覆盖原产物。
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createCallerFactory, createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { runRouter } from "~/server/api/routers/run";
import { missingProductionError } from "./run-parts";
import { projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { logger } from "~/lib/core/logger";
import { PROJECTS_SUBDIR, artifactDiskPath, generatedRoot } from "~/lib/media/output-paths";
import {
  collectArtifactUrls,
  normalizeReviewCharacters,
  normalizeReviewShots,
  reviewProjectFingerprint,
  rewriteArtifactUrls,
} from "~/lib/review-package/review-doc";
import {
  collectReviewImportPlan,
  parseReviewYaml,
  type ReviewImportPlan,
} from "~/lib/review-package/review-yaml";
import { buildReviewPackage } from "~/lib/review-package/review-package";
import {
  projectPackageFileName,
  buildProjectPackage,
  buildImportAssetPlan,
  parseProjectPackage,
  pickProductionSnapshot,
  reviewPackageFileName,
} from "~/lib/review-package/project-package";
import { readTextEntry, readZip } from "~/lib/review-package/zip";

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

function reviewAssetUrls(shotsRaw: unknown, charactersRaw: unknown): Array<string> {
  const shots = normalizeReviewShots(shotsRaw);
  const characters = normalizeReviewCharacters(charactersRaw);
  const urls: Array<string> = [];
  for (const shot of shots) {
    if (shot.imageUrl !== null) {
      urls.push(shot.imageUrl);
    }
    if (shot.previewUrl !== null) {
      urls.push(shot.previewUrl);
    }
  }
  for (const character of characters) {
    if (character.portraitUrl !== null) {
      urls.push(character.portraitUrl);
    }
    if (character.threeViewUrl !== null) {
      urls.push(character.threeViewUrl);
    }
  }
  return [...new Set(urls)];
}

type ReviewRunCaller = {
  setHumanRating: (input: {
    projectId: string;
    rating: number;
    shotId: string;
  }) => Promise<unknown>;
  setHumanVerdict: (input: {
    kind: "character" | "shot";
    note: string;
    pass: boolean;
    projectId: string;
    targetId: string;
  }) => Promise<unknown>;
  setScriptHumanVerdict: (input: {
    note: string;
    pass: boolean;
    projectId: string;
  }) => Promise<unknown>;
};
type ImportErrorRecord = { id: string; message: string; section: string };
type NoteClamp = (note: string, label: string) => string;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createNoteClamp(notes: Array<string>): NoteClamp {
  return (note, label) => {
    if (note.length <= 200) {
      return note;
    }
    notes.push(`${label} 的备注超过 200 字，已截断写回`);
    return note.slice(0, 200);
  };
}

async function applyScriptDecision(
  run: ReviewRunCaller,
  projectId: string,
  script: ReviewImportPlan["script"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<boolean> {
  if (script.pass === null) {
    return false;
  }
  try {
    await run.setScriptHumanVerdict({
      projectId,
      pass: script.pass,
      note: clampNote(script.note, "script"),
    });
    return true;
  } catch (error) {
    const message = errorMessage(error);
    logger.warn({ projectId, error: message }, "review_package_script_write_failed");
    errors.push({ section: "script", id: "script", message });
    return false;
  }
}

async function applyShotDecisions(
  run: ReviewRunCaller,
  projectId: string,
  shots: ReviewImportPlan["shots"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<{ ratings: number; verdicts: number }> {
  let verdicts = 0;
  let ratings = 0;
  for (const shot of shots) {
    if (shot.pass !== null) {
      try {
        await run.setHumanVerdict({
          projectId,
          kind: "shot",
          targetId: shot.id,
          pass: shot.pass,
          note: clampNote(shot.note, `shot:${shot.id}`),
        });
        verdicts += 1;
      } catch (error) {
        const message = errorMessage(error);
        logger.warn(
          { projectId, shotId: shot.id, error: message },
          "review_package_shot_verdict_failed",
        );
        errors.push({ section: "shots", id: shot.id, message });
      }
    }
    if (shot.rating !== null) {
      try {
        await run.setHumanRating({ projectId, shotId: shot.id, rating: shot.rating });
        ratings += 1;
      } catch (error) {
        const message = errorMessage(error);
        logger.warn(
          { projectId, shotId: shot.id, error: message },
          "review_package_shot_rating_failed",
        );
        errors.push({ section: "shots", id: shot.id, message });
      }
    }
  }
  return { verdicts, ratings };
}

async function applyCharacterDecisions(
  run: ReviewRunCaller,
  projectId: string,
  characters: ReviewImportPlan["characters"],
  clampNote: NoteClamp,
  errors: Array<ImportErrorRecord>,
): Promise<number> {
  let verdicts = 0;
  for (const character of characters) {
    try {
      await run.setHumanVerdict({
        projectId,
        kind: "character",
        targetId: character.id,
        pass: character.pass ?? true,
        note: clampNote(character.note, `character:${character.id}`),
      });
      verdicts += 1;
    } catch (error) {
      const message = errorMessage(error);
      logger.warn(
        { projectId, characterId: character.id, error: message },
        "review_package_character_verdict_failed",
      );
      errors.push({ section: "characters", id: character.id, message });
    }
  }
  return verdicts;
}

export const reviewPackageRouter = createTRPCRouter({
  /** 导出一集 / 一个项目的评审包 zip（script.md / shots.csv / frames / characters / review.yaml）。 */
  exportReviewPackage: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
      if (!row) {
        throw missingProductionError();
      }
      const [projectRow, assetBytes] = await Promise.all([
        projectRepository.findById(input.projectId),
        readAssetMap(reviewAssetUrls(row.shots, row.characters)),
      ]);
      const result = buildReviewPackage({
        assetBytes,
        generatedAt: new Date().toISOString(),
        projectId: input.projectId,
        projectTitle:
          projectRow?.userId === ctx.user.id
            ? projectRow.name
            : row.title === ""
              ? input.projectId
              : row.title,
        scriptMarkdown: typeof row.scriptMarkdown === "string" ? row.scriptMarkdown : "",
        shots: normalizeReviewShots(row.shots),
        characters: normalizeReviewCharacters(row.characters),
      });
      return {
        fileName: reviewPackageFileName(input.projectId),
        mimeType: "application/zip",
        base64: Buffer.from(result.zip).toString("base64"),
        size: result.zip.length,
        missingAssets: result.missingAssets,
        summary: {
          shots: result.document.shots.length,
          characters: result.document.characters.length,
          frames: result.document.shots.filter(
            (shot) => shot.frame !== null || shot.sketch !== null,
          ).length,
        },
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
      const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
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
      const clampNote = createNoteClamp(notes);
      const script = await applyScriptDecision(
        run,
        input.projectId,
        plan.script,
        clampNote,
        errors,
      );
      const shotApplied = await applyShotDecisions(
        run,
        input.projectId,
        plan.shots,
        clampNote,
        errors,
      );
      const characterVerdicts = await applyCharacterDecisions(
        run,
        input.projectId,
        plan.characters,
        clampNote,
        errors,
      );
      return {
        applied: {
          script,
          shotVerdicts: shotApplied.verdicts,
          shotRatings: shotApplied.ratings,
          characterVerdicts,
        },
        stale,
        warning,
        notes,
        errors,
      };
    }),

  /** 导出整个项目包：画布项目 + 生产数据 + 引用到的产物目录 + manifest。 */
  exportProjectPackage: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const projectRow = await projectRepository.findById(input.projectId);
      if (!projectRow || projectRow.userId !== ctx.user.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "项目不存在" });
      }
      const productionRow = await productionRepository.getForUser(ctx.user.id, input.projectId);
      const project = {
        name: projectRow.name,
        nodes: projectRow.nodes,
        edges: projectRow.edges,
      };
      const production = pickProductionSnapshot(productionRow);
      const urls = collectArtifactUrls({ project, production });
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

  /** 导入项目包：新建独立项目 id，资产写到新项目目录并改写引用，原项目与原产物不动。 */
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
      const newProjectId = `proj_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
      const plan = buildImportAssetPlan({
        assets: parsed.manifest.assets,
        newProjectId,
      });
      const root = generatedRoot();
      const targetDir = path.join(root, PROJECTS_SUBDIR, newProjectId, "package");
      if (!targetDir.startsWith(root + path.sep)) {
        throw badRequest("项目包导入目录越界");
      }
      const mapping = new Map<string, string>();
      try {
        await mkdir(targetDir, { recursive: true });
        for (const item of plan) {
          const bytes = parsed.assets.get(item.path);
          if (bytes === undefined) {
            throw badRequest(`项目包缺少资产：${item.path}`);
          }
          const target = path.join(targetDir, item.newFileName);
          if (!target.startsWith(targetDir + path.sep)) {
            throw badRequest(`项目包资产文件名不合法：${item.newFileName}`);
          }
          await writeFile(target, bytes, { flag: "wx" });
          mapping.set(item.oldUrl, item.newUrl);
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
        await rm(targetDir, { recursive: true, force: true }).catch(() => undefined);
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
