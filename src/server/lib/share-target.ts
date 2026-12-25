import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { and, eq } from "drizzle-orm";

import { productionRepository } from "~/lib/core/repository-production";
import { artifactDiskPath, generatedRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { isShareObjectType, type ShareObjectType } from "~/lib/share-token/token";
import { db } from "~/server/db";
import { filmProject, filmShot } from "~/server/db/schema";

export type ShareMediaTarget =
  | { fileName: string; kind: "video"; sourcePath: string }
  | { fileName: string; kind: "archive"; projectId: string };

export type ShareResolvedTarget = {
  media: ShareMediaTarget;
  projectId: string | null;
  title: string;
};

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
  return isWithinGeneratedRoot(abs, generatedRoot()) ? abs : null;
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

async function resolveFilm(userId: string, objectId: string): Promise<ShareResolvedTarget | null> {
  const rows = await db
    .select()
    .from(filmProject)
    .where(and(eq(filmProject.id, objectId), eq(filmProject.userId, userId)))
    .limit(1);
  const film = rows[0];
  if (!film || typeof film.finalVideo !== "string" || film.finalVideo === "") {
    return null;
  }
  const sourcePath = resolveShareMediaPath(film.finalVideo);
  if (sourcePath === null || !(await isFile(sourcePath))) {
    return null;
  }
  return {
    media: {
      fileName: safeFileName(film.title, `film-${film.id}`, ".mp4"),
      kind: "video",
      sourcePath,
    },
    projectId: film.projectId ?? null,
    title: film.title,
  };
}

async function resolveShot(userId: string, objectId: string): Promise<ShareResolvedTarget | null> {
  const rows = await db
    .select({ film: filmProject, shot: filmShot })
    .from(filmShot)
    .innerJoin(filmProject, eq(filmShot.filmId, filmProject.id))
    .where(and(eq(filmShot.id, objectId), eq(filmProject.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row || typeof row.shot.videoPath !== "string" || row.shot.videoPath === "") {
    return null;
  }
  const sourcePath = resolveShareMediaPath(row.shot.videoPath);
  if (sourcePath === null || !(await isFile(sourcePath))) {
    return null;
  }
  const heading = row.shot.heading ?? row.shot.prompt;
  return {
    media: {
      fileName: safeFileName(
        `${row.film.title}-shot-${row.shot.order + 1}`,
        `shot-${row.shot.id}`,
        ".mp4",
      ),
      kind: "video",
      sourcePath,
    },
    projectId: row.film.projectId ?? null,
    title: heading === "" ? row.film.title : `${row.film.title} · ${heading}`,
  };
}

async function resolveReviewPackage(
  userId: string,
  projectId: string,
): Promise<ShareResolvedTarget | null> {
  const row = await productionRepository.getForUser(userId, projectId);
  if (!row) {
    return null;
  }
  const title = row.title === "" ? projectId : row.title;
  return {
    media: {
      fileName: safeFileName(title, `review-package-${projectId}`, "-review.zip"),
      kind: "archive",
      projectId,
    },
    projectId,
    title,
  };
}

/** 按分享对象解析归属与媒体文件（越权 / 不存在 / 文件缺失统一返回 null）。 */
export async function resolveShareTarget(
  userId: string,
  objectType: string,
  objectId: string,
): Promise<ShareResolvedTarget | null> {
  if (!isShareObjectType(objectType) || objectId === "") {
    return null;
  }
  return resolveByType(userId, objectType, objectId);
}

async function resolveByType(
  userId: string,
  objectType: ShareObjectType,
  objectId: string,
): Promise<ShareResolvedTarget | null> {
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
      return null;
    }
  }
}
