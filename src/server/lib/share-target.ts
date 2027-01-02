import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";

import { productionRepository } from "~/lib/core/repository-production";
import type { RbacAction, RbacResource, RbacRole } from "~/lib/auth/rbac";
import { artifactDiskPath, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { isShareObjectType, type ShareObjectType } from "~/lib/share-token/token";
import { db } from "~/server/db";
import { filmProject, filmShot } from "~/server/db/schema";
import { createStorageAuthzContext } from "./storage-authz";

export type ShareMediaTarget =
  | { fileName: string; kind: "video"; sourcePath: string }
  | { fileName: string; kind: "archive"; projectId: string };

export type ShareResolvedTarget = {
  media: ShareMediaTarget;
  projectId: string | null;
  title: string;
};

export type ShareDeniedInfo = {
  objectId: string;
  objectType: string;
  projectId: string | null;
  reason: string;
  role: RbacRole | null;
};

export type ShareTargetResolution =
  | { info: ShareDeniedInfo; status: "denied" }
  | { status: "not_found" }
  | { status: "ok"; target: ShareResolvedTarget };

/** 只接受产物根内的文件：`/api/generated/...` 地址，或解析后仍落在产物根内的绝对路径。 */
export function resolveShareMediaPath(raw: string): string | null {
  const fromUrl = artifactDiskPath(raw);
  if (fromUrl !== null) {
    return fromUrl;
  }
  if (!path.isAbsolute(raw)) {
    return null;
  }
  const abs = path.resolve(raw);
  return isWithinGeneratedRoot(abs) ? abs : null;
}

async function isFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    /* catch-ignore: 文件不存在时按对象不可用返回 null，由授权层给出 404 */
    return false;
  }
}

const ILLEGAL_FILE_NAME_CHARS = new Set(String.raw`\/:*?"<>|`);

function safeFileName(title: string, fallback: string, ext: string): string {
  const cleaned = [...title]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0x20 || ILLEGAL_FILE_NAME_CHARS.has(char) ? " " : char;
    })
    .join("")
    .trim()
    .slice(0, 80);
  return `${cleaned === "" ? fallback : cleaned}${ext}`;
}

type AccessVerdict = { allowed: boolean; role: RbacRole | null };

type ShareSourcePermission = { action: RbacAction; resource: RbacResource };

/** 各分享对象创建所需源权限：评审包按项目导出（edit:project），成片/镜头要求项目可见。 */
export const SHARE_SOURCE_PERMISSION: Record<string, ShareSourcePermission> = {
  film: { action: "view", resource: "project" },
  review_package: { action: "edit", resource: "project" },
  shot: { action: "view", resource: "project" },
};

function shareSourcePermission(objectType: string): ShareSourcePermission {
  return SHARE_SOURCE_PERMISSION[objectType] ?? { action: "view", resource: "project" };
}

async function authorizeOwnedOrProject(
  userId: string,
  ownerUserId: string,
  projectId: string | null,
  required: ShareSourcePermission,
): Promise<AccessVerdict> {
  if (ownerUserId === userId) {
    return { allowed: true, role: "director" };
  }
  if (projectId === null || projectId === "") {
    return { allowed: false, role: null };
  }
  const authorizer = await createStorageAuthzContext(userId);
  const access = authorizer.checkProject(projectId, required.action, required.resource);
  return { allowed: access.allowed, role: access.role };
}

async function resolveFilm(userId: string, objectId: string): Promise<ShareTargetResolution> {
  const rows = await db.select().from(filmProject).where(eq(filmProject.id, objectId)).limit(1);
  const film = rows[0];
  if (!film || typeof film.finalVideo !== "string" || film.finalVideo === "") {
    return { status: "not_found" };
  }
  const projectId = film.projectId ?? null;
  const verdict = await authorizeOwnedOrProject(
    userId,
    film.userId,
    projectId,
    shareSourcePermission("film"),
  );
  if (!verdict.allowed) {
    return {
      info: {
        objectId,
        objectType: "film",
        projectId,
        reason: "forbidden",
        role: verdict.role,
      },
      status: "denied",
    };
  }
  const sourcePath = resolveShareMediaPath(film.finalVideo);
  if (sourcePath === null || !(await isFile(sourcePath))) {
    return { status: "not_found" };
  }
  return {
    status: "ok",
    target: {
      media: {
        fileName: safeFileName(film.title, `film-${film.id}`, ".mp4"),
        kind: "video",
        sourcePath,
      },
      projectId,
      title: film.title,
    },
  };
}

async function resolveShot(userId: string, objectId: string): Promise<ShareTargetResolution> {
  const rows = await db
    .select({ film: filmProject, shot: filmShot })
    .from(filmShot)
    .innerJoin(filmProject, eq(filmShot.filmId, filmProject.id))
    .where(eq(filmShot.id, objectId))
    .limit(1);
  const row = rows[0];
  if (!row || typeof row.shot.videoPath !== "string" || row.shot.videoPath === "") {
    return { status: "not_found" };
  }
  const projectId = row.film.projectId ?? null;
  const verdict = await authorizeOwnedOrProject(
    userId,
    row.film.userId,
    projectId,
    shareSourcePermission("shot"),
  );
  if (!verdict.allowed) {
    return {
      info: {
        objectId,
        objectType: "shot",
        projectId,
        reason: "forbidden",
        role: verdict.role,
      },
      status: "denied",
    };
  }
  const sourcePath = resolveShareMediaPath(row.shot.videoPath);
  if (sourcePath === null || !(await isFile(sourcePath))) {
    return { status: "not_found" };
  }
  const heading = row.shot.heading ?? row.shot.prompt;
  return {
    status: "ok",
    target: {
      media: {
        fileName: safeFileName(
          `${row.film.title}-shot-${row.shot.order + 1}`,
          `shot-${row.shot.id}`,
          ".mp4",
        ),
        kind: "video",
        sourcePath,
      },
      projectId,
      title: heading === "" ? row.film.title : `${row.film.title} · ${heading}`,
    },
  };
}

async function resolveReviewPackage(
  userId: string,
  projectId: string,
): Promise<ShareTargetResolution> {
  const row = await productionRepository.getByProjectId(projectId);
  if (!row) {
    return { status: "not_found" };
  }
  const verdict = await authorizeOwnedOrProject(
    userId,
    row.userId,
    projectId,
    shareSourcePermission("review_package"),
  );
  if (!verdict.allowed) {
    return {
      info: {
        objectId: projectId,
        objectType: "review_package",
        projectId,
        reason: "forbidden",
        role: verdict.role,
      },
      status: "denied",
    };
  }
  const title = row.title === "" ? projectId : row.title;
  return {
    status: "ok",
    target: {
      media: {
        fileName: safeFileName(title, `review-package-${projectId}`, "-review.zip"),
        kind: "archive",
        projectId,
      },
      projectId,
      title,
    },
  };
}

/** 按分享对象解析归属与媒体文件，并给出「不存在 / 无权限 / 成功」三态（创建分享时区分审计）。 */
export async function resolveShareTargetDetailed(
  userId: string,
  objectType: string,
  objectId: string,
): Promise<ShareTargetResolution> {
  if (!isShareObjectType(objectType) || objectId === "") {
    return { status: "not_found" };
  }
  return resolveByType(userId, objectType, objectId);
}

/** 兼容分享访问链路：越权 / 不存在 / 文件缺失统一返回 null。 */
export async function resolveShareTarget(
  userId: string,
  objectType: string,
  objectId: string,
): Promise<ShareResolvedTarget | null> {
  const resolved = await resolveShareTargetDetailed(userId, objectType, objectId);
  return resolved.status === "ok" ? resolved.target : null;
}

async function resolveByType(
  userId: string,
  objectType: ShareObjectType,
  objectId: string,
): Promise<ShareTargetResolution> {
  switch (objectType) {
    case "film": {
      return resolveFilm(userId, objectId);
    }
    case "shot": {
      return resolveShot(userId, objectId);
    }
    case "review_package": {
      return resolveReviewPackage(userId, objectId);
    }
    default: {
      return { status: "not_found" };
    }
  }
}
