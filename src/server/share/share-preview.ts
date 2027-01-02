/* sequential-await: 按优先级依次探测字体文件，命中第一个可用字体即返回 */
import "server-only";

import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

import { logger } from "~/lib/core/logger";
import { generatedRoot } from "~/lib/media/output-paths";
import {
  buildShareWatermarkText,
  buildWatermarkFfmpegArgs,
  buildWatermarkFontCandidates,
} from "~/lib/share-token/watermark";
import { isFFmpegAvailable, runFFmpeg } from "~/server/film/compose-ffmpeg";
import type { ShareLinkRow } from "../lib/share-access";

export class SharePreviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SharePreviewError";
  }
}

async function statFile(filePath: string): Promise<{ mtimeMs: number; size: number } | null> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null;
  } catch {
    /* catch-ignore: 文件缺失时由调用方按 404 / 重新生成处理 */
    return null;
  }
}

async function resolveWatermarkFont(shareId: string): Promise<string> {
  const candidates = buildWatermarkFontCandidates();
  for (const candidate of candidates) {
    if ((await statFile(candidate)) !== null) {
      return candidate;
    }
  }
  logger.error({ candidates, shareId }, "share_preview_cjk_font_missing");
  throw new SharePreviewError(
    "未找到可用的中文字体（如微软雅黑或 Noto CJK），无法生成带水印预览；可设置 COMFYAPP_WATERMARK_FONT 指定字体文件",
  );
}

/**
 * 生成并缓存预览档：用 ffmpeg drawtext 把「被分享者标识 + 时间 + 有效期」烧进画面。
 * 缓存按源文件 mtime/size 命名；源文件更新会自动重新生成。母版文件永不改写。
 */
export async function ensureWatermarkedPreview(input: {
  record: Pick<ShareLinkRow, "expiresAt" | "id" | "recipient" | "watermark">;
  sourcePath: string;
}): Promise<string> {
  const { record, sourcePath } = input;
  if (!record.watermark) {
    return sourcePath;
  }
  const sourceStat = await statFile(sourcePath);
  if (!sourceStat) {
    throw new SharePreviewError("源视频不存在或已被移除");
  }
  const dir = path.join(generatedRoot(), "share", record.id);
  await fs.mkdir(dir, { recursive: true });
  const target = path.join(dir, `preview-${Math.round(sourceStat.mtimeMs)}-${sourceStat.size}.mp4`);
  if ((await statFile(target)) !== null) {
    return target;
  }
  if (!(await isFFmpegAvailable())) {
    throw new SharePreviewError("未检测到 ffmpeg，无法生成带水印预览");
  }
  const fontFilePath = await resolveWatermarkFont(record.id);
  const watermarkText = buildShareWatermarkText({
    expiresAt: record.expiresAt,
    generatedAt: new Date(),
    recipient: record.recipient,
  });
  const textFile = path.join(dir, `.watermark-${randomUUID()}.txt`);
  const tempTarget = path.join(dir, `.preview-${randomUUID()}.mp4`);
  try {
    await fs.writeFile(textFile, watermarkText, "utf8");
    const result = await runFFmpeg(
      buildWatermarkFfmpegArgs({
        fontFilePath,
        sourcePath,
        targetPath: tempTarget,
        textFilePath: textFile,
      }),
      undefined,
      10 * 60 * 1000,
    );
    if (result.code !== 0) {
      logger.error(
        { filmId: record.id, stderrTail: result.stderr.slice(-2000) },
        "share_preview_ffmpeg_failed",
      );
      throw new SharePreviewError(`生成带水印预览失败（ffmpeg 退出码 ${result.code}）`);
    }
    const outputStat = await statFile(tempTarget);
    if (!outputStat || outputStat.size === 0) {
      throw new SharePreviewError("生成带水印预览失败：输出文件为空");
    }
    try {
      await fs.rename(tempTarget, target);
    } catch (renameError) {
      /* catch-ignore: 并发请求可能已先写入同一缓存文件；目标存在即可复用，否则原样抛出 */
      if ((await statFile(target)) === null) {
        throw renameError;
      }
    }
    return target;
  } catch (error) {
    /* catch-ignore: 失败时清理临时文件，错误由下方统一转换为 SharePreviewError */
    await fs.rm(tempTarget, { force: true }).catch(() => undefined);
    if (error instanceof SharePreviewError) {
      throw error;
    }
    logger.error(
      { error: error instanceof Error ? error.message : String(error), shareId: record.id },
      "share_preview_render_failed",
    );
    throw new SharePreviewError("生成带水印预览失败");
  } finally {
    /* catch-ignore: 临时水印文本清理失败不覆盖主结果 */
    await fs.rm(textFile, { force: true }).catch(() => undefined);
  }
}
