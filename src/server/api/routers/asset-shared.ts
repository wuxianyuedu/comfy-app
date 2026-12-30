import { createHash } from "node:crypto";

import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { normalizeFolderPath } from "~/lib/media/asset-folders";
import { kindOf } from "~/lib/media/media-kind";
import { extForMime } from "~/lib/media/mime-ext";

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

export const categorySchema = z.enum(ASSET_CATEGORY_KEYS);
export const scopeSchema = z.enum(ASSET_SCOPE_KEYS);

/** 产物 → 资产媒体类型：扩展名判据（`kindOf`）优先，其余按文档收口。 */
export function assetMediaTypeOf(path: string): "image" | "video" | "audio" | "document" {
  const kind = kindOf(path);
  if (kind === "image" || kind === "video" || kind === "audio") {
    return kind;
  }
  return "document";
}

/** 资产名：提示词前 24 字符优先，退回工作流名，再退「未命名资产」。 */
export function assetNameOf(
  prompt: string | null,
  workflowName: string,
  index: number,
  total: number,
) {
  const base = (prompt ?? "").replaceAll(/\s+/g, " ").trim().slice(0, 24);
  if (base !== "") {
    return total > 1 ? `${base} · ${index + 1}` : base;
  }
  return workflowName === "" ? `未命名资产 · ${index + 1}` : `${workflowName} · ${index + 1}`;
}

/** 远端 / 上传来源的幂等键：来源标识 + 内容摘要。存在 params.sourceKey，
 *  由 `repository.findBySourceKey` 在同归属内查重，命中就不落第二份文件。 */
export function sourceKeyOf(source: string, bytes: Buffer): string {
  return createHash("sha256").update(source).update(":").update(bytes).digest("hex");
}

/** 远端图片 content-type → 落盘扩展名（映射走 mime-ext 唯一出口，不另写第二张表）。 */
export function remoteImageExtension(contentType: string): string {
  return extForMime(contentType) ?? "png";
}

/** 远端生图结果的最大可接受体积（20MB；防止把超大外链拉进本机）。 */
export const REMOTE_IMAGE_MAX_BYTES = 20 * 1024 * 1024;

/**
 * 归属档 → 读写必须带的 `projectId`。
 * 项目档未指定项目时直接拒绝（BAD_REQUEST），不让读写退化成「全部项目」。
 */
export function requireProjectIdForScope(
  scope: "public" | "project",
  projectId: string | undefined,
): string | undefined {
  if (scope !== "project") {
    return undefined;
  }
  const trimmed = projectId?.trim() ?? "";
  if (trimmed === "") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "项目资产必须指定所属项目（projectId）",
    });
  }
  return trimmed;
}

/** 子目录入参：统一经 `normalizeFolderPath` 规范化，空串视为 null，非法路径拒绝。 */
export function normalizeAssetSubdir(subdir: string | undefined): string | null {
  if (subdir === undefined || subdir.trim() === "") {
    return null;
  }
  const normalized = normalizeFolderPath(subdir);
  if (normalized === null) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "子目录路径不合法：每段不能为空、不能是 . 或 ..、不能含控制字符、单段不超过 60 字、总长不超过 120 字",
    });
  }
  return normalized;
}

/** 上传 data URL 的字符上限：20MB 二进制按 base64 约 27.96MB 字符，留一点余量。 */
export const UPLOAD_DATA_URL_MAX_CHARS = 28 * 1024 * 1024;
