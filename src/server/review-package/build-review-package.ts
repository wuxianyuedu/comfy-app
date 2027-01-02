/* sequential-await: 逐个资产顺序读取，保持缺件日志与产物顺序稳定 */
import "server-only";

import { readFile } from "node:fs/promises";

import { logger } from "~/lib/core/logger";
import { projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import type { RbacAction } from "~/lib/auth/rbac";
import { artifactDiskPath } from "~/lib/media/output-paths";
import { normalizeReviewCharacters, normalizeReviewShots } from "~/lib/review-package/review-doc";
import { buildReviewPackage } from "~/lib/review-package/review-package";
import { reviewPackageFileName } from "~/lib/review-package/project-package";
import {
  auditPermissionDenied,
  createStorageAuthzContext,
  enforceArtifactAccess,
  StorageAccessDeniedError,
} from "~/server/lib/storage-authz";

export type BuiltReviewPackage = {
  fileName: string;
  missingAssets: Array<string>;
  size: number;
  summary: { characters: number; frames: number; shots: number };
  zip: Uint8Array;
};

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

async function readAssetBytes(url: string): Promise<Uint8Array | null> {
  const abs = artifactDiskPath(url);
  if (abs === null) {
    return null;
  }
  try {
    return new Uint8Array(await readFile(abs));
  } catch (error) {
    logger.warn(
      { error: error instanceof Error ? error.message : String(error), url },
      "review_package_artifact_unreadable",
    );
    return null;
  }
}

async function readAssetMap(urls: ReadonlyArray<string>): Promise<Map<string, Uint8Array>> {
  const map = new Map<string, Uint8Array>();
  for (const url of urls) {
    const bytes = await readAssetBytes(url);
    if (bytes !== null) {
      map.set(url, bytes);
    }
  }
  return map;
}

/** 按项目生成评审包 zip（评审包分享下载与 tRPC 导出口共用同一份构建）。 */
export async function buildReviewPackageForProject(
  userId: string,
  projectId: string,
  options?: { auditPath?: string; headers?: Headers; requiredAction?: RbacAction },
): Promise<BuiltReviewPackage | null> {
  const row = await productionRepository.getByProjectId(projectId);
  if (!row) {
    return null;
  }
  const headers = options?.headers ?? new Headers();
  const auditPath = options?.auditPath ?? "/reviewPackage.exportReviewPackage";
  const requiredAction = options?.requiredAction ?? "view";
  const authorizer = await createStorageAuthzContext(userId);
  const projectAccess = authorizer.checkProject(projectId, requiredAction, "project");
  if (!projectAccess.allowed) {
    await auditPermissionDenied({
      action: requiredAction,
      headers,
      objectId: projectId,
      objectType: "project",
      path: auditPath,
      projectId,
      reason: projectAccess.reason,
      role: projectAccess.role,
      userId,
    });
    throw new StorageAccessDeniedError("当前角色无权导出该项目", projectAccess);
  }
  const urls = reviewAssetUrls(row.shots, row.characters);
  for (const url of urls) {
    await enforceArtifactAccess({
      action: requiredAction,
      auditPath,
      authorizer,
      headers,
      target: { projectId },
      url,
      userId,
    });
  }
  const [projectRow, assetBytes] = await Promise.all([
    projectRepository.findById(projectId),
    readAssetMap(urls),
  ]);
  const result = buildReviewPackage({
    assetBytes,
    generatedAt: new Date().toISOString(),
    projectId,
    projectTitle:
      projectRow?.userId === userId ? projectRow.name : row.title === "" ? projectId : row.title,
    scriptMarkdown: typeof row.scriptMarkdown === "string" ? row.scriptMarkdown : "",
    shots: normalizeReviewShots(row.shots),
    characters: normalizeReviewCharacters(row.characters),
  });
  return {
    fileName: reviewPackageFileName(projectId),
    missingAssets: result.missingAssets,
    size: result.zip.length,
    summary: {
      characters: result.document.characters.length,
      frames: result.document.shots.filter((shot) => shot.frame !== null || shot.sketch !== null)
        .length,
      shots: result.document.shots.length,
    },
    zip: result.zip,
  };
}
