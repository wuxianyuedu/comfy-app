// ── MCP 取图内容（image content block）────────────────────────────
// MCP 工具长期只回文本 JSON，多模态客户端看不到产物图；这里把「图片引用 → 可放进回包的 image 块」
// 收成唯一实现：支持 data URL、应用产物地址、file:// 与远程 http(s)，默认把最长边降采样到 1024，
// 避免整张原图把上下文撑爆。纯 Node 宿主（stdio MCP）也会加载本模块，不引 server-only。

import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { clampInt } from "~/lib/clamp";
import { parseDataUrl, isInlineMedia } from "~/lib/media/data-url";
import { DEFAULT_IMAGE_MIME, extOfPath, mimeForExt } from "~/lib/media/mime-ext";
import { artifactDiskPath, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { runFFmpeg } from "~/server/film/compose-ffmpeg";
import * as orchestrator from "~/server/workshop/orchestrator";
import { MAX_REMOTE_MEDIA_BYTES, readResponseBufferCapped } from "~/server/workshop/comfyui-media";

export const DEFAULT_IMAGE_MAX_WIDTH = 1024;
const MAX_IMAGE_BYTES = 24 * 1024 * 1024;

export type McpImageContent = {
  data: string;
  mimeType: string;
  type: "image";
};

export type McpTextContent = {
  text: string;
  type: "text";
};

export type ImageContentBlockResult = {
  block: McpImageContent;
  meta: {
    bytes: number;
    downscaled: boolean;
    height?: number;
    maxWidth: number;
    mimeType: string;
    url: string;
    warning?: string;
    width?: number;
  };
};

/** 构造一个 MCP image 内容块（MCP 规范：base64 + mimeType）。 */
export function imageContent(data: string, mimeType: string): McpImageContent {
  return { data, mimeType, type: "image" };
}

/** 把 JSON 值与 image 块拼成一个工具回包：image 在前、文本 JSON 在后。 */
export function jsonWithImageContent(
  image: McpImageContent,
  value: unknown,
): { content: Array<McpImageContent | McpTextContent> } {
  return {
    content: [image, { text: JSON.stringify(value, null, 2), type: "text" }],
  };
}

/** 读图片引用为字节 + MIME。纯 Node 版（MCP stdio 不能加载 server-only 的 media-source）。 */
export async function loadImageBytes(src: string): Promise<{ buffer: Buffer; mime: string }> {
  if (isInlineMedia(src)) {
    return decodeInlineImage(src);
  }
  if (src.startsWith("file://")) {
    return readGeneratedImage(fileUrlToLocalPath(src));
  }
  if (src.startsWith("/")) {
    return readArtifactImage(src);
  }
  if (/^https?:\/\//.test(src)) {
    return fetchRemoteImage(src);
  }
  throw new Error(`不支持的图片来源: ${src.slice(0, 64)}`);
}

function decodeInlineImage(src: string): { buffer: Buffer; mime: string } {
  const parsed = parseDataUrl(src);
  if (!parsed) {
    throw new Error("data URL 格式无效");
  }
  const buffer = Buffer.from(parsed.base64, "base64");
  if (buffer.byteLength === 0) {
    throw new Error("data URL 解码为空");
  }
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
  return { buffer, mime: parsed.mime || DEFAULT_IMAGE_MIME };
}

async function readGeneratedImage(abs: string): Promise<{ buffer: Buffer; mime: string }> {
  if (!isWithinGeneratedRoot(abs)) {
    throw new Error("本地文件地址不在产物根内");
  }
  return readArtifactFile(abs);
}

async function readArtifactImage(src: string): Promise<{ buffer: Buffer; mime: string }> {
  const abs = artifactDiskPath(src);
  if (abs === null) {
    throw new Error(`无法定位本地生成文件: ${src}`);
  }
  return readArtifactFile(abs);
}

async function readArtifactFile(abs: string): Promise<{ buffer: Buffer; mime: string }> {
  const buffer = await readLocalImage(abs);
  return { buffer, mime: mimeForExt(extOfPath(abs)) ?? DEFAULT_IMAGE_MIME };
}

async function fetchRemoteImage(src: string): Promise<{ buffer: Buffer; mime: string }> {
  const res = await safeFetch(src, {
    scenario: "remote-media",
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    throw new Error(`拉取图片失败 (${res.status})`);
  }
  const buffer = await readResponseBufferCapped(res, MAX_REMOTE_MEDIA_BYTES);
  const header = res.headers.get("content-type")?.split(";")[0]?.trim();
  const mime =
    header?.startsWith("image/") === true
      ? header
      : (mimeForExt(extOfPath(src)) ?? DEFAULT_IMAGE_MIME);
  return { buffer, mime };
}

function fileUrlToLocalPath(src: string): string {
  try {
    return fileURLToPath(src);
  } catch {
    throw new Error(`本地文件地址不合法: ${src.slice(0, 80)}`);
  }
}

async function readLocalImage(abs: string): Promise<Buffer> {
  const buffer = await fs.readFile(abs);
  if (buffer.byteLength > MAX_IMAGE_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
  return buffer;
}

/** 读常见图片头里的自然尺寸（足够跳过「本来就 ≤1024」的原图）。 */
export function imageDimensionsOf(buffer: Buffer): { height: number; width: number } | null {
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer.subarray(1, 4).toString("ascii") === "PNG"
  ) {
    return { height: buffer.readUInt32BE(20), width: buffer.readUInt32BE(16) };
  }
  if (
    buffer.length >= 10 &&
    (buffer.subarray(0, 6).toString("ascii") === "GIF87a" ||
      buffer.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    return { height: buffer.readUInt16LE(8), width: buffer.readUInt16LE(6) };
  }
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    return jpegDimensionsOf(buffer);
  }
  return null;
}

function jpegDimensionsOf(buffer: Buffer): { height: number; width: number } | null {
  let offset = 2;
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buffer[offset + 1];
    if (marker === undefined) {
      return null;
    }
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      offset += 2;
      continue;
    }
    const segmentLength = buffer.readUInt16BE(offset + 2);
    const isSof =
      marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      return {
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    if (segmentLength < 2) {
      return null;
    }
    offset += 2 + segmentLength;
  }
  return null;
}

/** 降采样到最长边 ≤ maxWidth；已足够小或失败时回原图（失败带 warning，不阻断取图）。 */
export async function downscaleImageForMcp(input: {
  buffer: Buffer;
  maxWidth?: number;
  mime: string;
}): Promise<{
  buffer: Buffer;
  downscaled: boolean;
  height?: number;
  mime: string;
  warning?: string;
  width?: number;
}> {
  const maxWidth = clampInt(input.maxWidth ?? DEFAULT_IMAGE_MAX_WIDTH, 64, 4096, {
    mode: "trunc",
  });
  const dimensions = imageDimensionsOf(input.buffer);
  if (dimensions && Math.max(dimensions.width, dimensions.height) <= maxWidth) {
    return { ...input, downscaled: false, ...dimensions };
  }
  try {
    const resized = await resizeWithFfmpeg(input.buffer, input.mime, maxWidth);
    const resizedDims = imageDimensionsOf(resized);
    const result: {
      buffer: Buffer;
      downscaled: boolean;
      height?: number;
      mime: string;
      width?: number;
    } = { buffer: resized, downscaled: true, mime: "image/png" };
    if (resizedDims) {
      result.height = resizedDims.height;
      result.width = resizedDims.width;
    }
    return result;
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const fallback: {
      buffer: Buffer;
      downscaled: boolean;
      height?: number;
      mime: string;
      warning: string;
      width?: number;
    } = {
      buffer: input.buffer,
      downscaled: false,
      mime: input.mime,
      warning: `ffmpeg 降采样失败，已返回原图：${detail}`,
    };
    if (dimensions) {
      fallback.height = dimensions.height;
      fallback.width = dimensions.width;
    }
    return fallback;
  }
}

async function resizeWithFfmpeg(buffer: Buffer, mime: string, maxWidth: number): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(tmpdir(), "workshop-mcp-img-"));
  try {
    const ext = extForMime(mime);
    const inputPath = path.join(dir, `in.${ext}`);
    const outputPath = path.join(dir, "out.png");
    await fs.writeFile(inputPath, buffer);
    const filter = `scale=w='min(iw,${maxWidth})':h='min(ih,${maxWidth})':force_original_aspect_ratio=decrease`;
    const result = await runFFmpeg(
      ["-y", "-i", inputPath, "-vf", filter, "-frames:v", "1", outputPath],
      undefined,
      30_000,
    );
    if (result.code !== 0) {
      throw new Error(result.stderr.slice(-200) || `ffmpeg exit ${result.code}`);
    }
    const resized = await fs.readFile(outputPath);
    if (resized.byteLength === 0 || resized.byteLength > MAX_IMAGE_BYTES) {
      throw new Error("降采样输出为空或过大");
    }
    return resized;
  } finally {
    await fs.rm(dir, { force: true, recursive: true }).catch(() => undefined);
  }
}

function extForMime(mime: string): string {
  if (mime === "image/jpeg") {
    return "jpg";
  }
  if (mime === "image/webp") {
    return "webp";
  }
  if (mime === "image/gif") {
    return "gif";
  }
  if (mime === "image/bmp") {
    return "bmp";
  }
  return "png";
}

/** 一次完成「读图 + 降采样 + 编码成 MCP image 块」。 */
export async function loadImageContentBlock(input: {
  maxWidth?: number;
  src: string;
}): Promise<ImageContentBlockResult> {
  const { buffer, mime } = await loadImageBytes(input.src);
  const resized = await downscaleImageForMcp({
    buffer,
    mime,
    ...(input.maxWidth === undefined ? {} : { maxWidth: input.maxWidth }),
  });
  return {
    block: imageContent(resized.buffer.toString("base64"), resized.mime),
    meta: {
      bytes: resized.buffer.byteLength,
      downscaled: resized.downscaled,
      maxWidth: input.maxWidth ?? DEFAULT_IMAGE_MAX_WIDTH,
      mimeType: resized.mime,
      url: input.src,
      ...(resized.warning === undefined ? {} : { warning: resized.warning }),
      ...(resized.width === undefined ? {} : { width: resized.width }),
      ...(resized.height === undefined ? {} : { height: resized.height }),
    },
  };
}

export type GetImageArgs = {
  characterId?: string | undefined;
  sessionId?: string | undefined;
  shotId?: string | undefined;
  url?: string | undefined;
};
type WorkshopSessionState = NonNullable<Awaited<ReturnType<typeof orchestrator.getSession>>>;

/** 把 shotId / characterId / 直接 url 解析成一张可取回的图片引用。 */
export async function resolveGetImageSrc(args: GetImageArgs): Promise<string> {
  const url = args.url?.trim();
  if (url !== undefined && url !== "") {
    return directImageUrl(args, url);
  }
  const target = pickImageTarget(args);
  if (!args.sessionId) {
    throw new Error("按 shotId/characterId 取图需要 sessionId");
  }
  const state = await orchestrator.getSession(args.sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${args.sessionId}`);
  }
  return target.kind === "shot"
    ? shotImageSrc(state, target.id)
    : characterImageSrc(state, target.id);
}

function directImageUrl(args: GetImageArgs, url: string): string {
  if (args.shotId !== undefined || args.characterId !== undefined) {
    throw new Error("url 与 shotId/characterId 只能给一个");
  }
  return url;
}

function pickImageTarget(args: GetImageArgs): { id: string; kind: "character" | "shot" } {
  if (args.shotId !== undefined && args.characterId !== undefined) {
    throw new Error("shotId 与 characterId 只能给一个");
  }
  if (args.shotId !== undefined) {
    return { id: args.shotId, kind: "shot" };
  }
  if (args.characterId === undefined) {
    throw new Error("需要 shotId、characterId 或 url 之一");
  }
  return { id: args.characterId, kind: "character" };
}

function shotImageSrc(state: WorkshopSessionState, shotId: string): string {
  const shot = state.shots.find((item) => item.id === shotId);
  if (!shot) {
    throw new Error(`镜头不存在：${shotId}`);
  }
  if (!shot.imageUrl) {
    throw new Error(
      `镜头还没有图片：${shotId}（请先 workshop_generate_image 并用 workshop_poll_task 等任务完成）`,
    );
  }
  return shot.imageUrl;
}

function characterImageSrc(state: WorkshopSessionState, characterId: string): string {
  const character = state.characters.find((item) => item.id === characterId);
  if (!character) {
    throw new Error(`角色不存在：${characterId}`);
  }
  const latestPortrait = [...(character.portraits ?? [])].sort(
    (a, b) => b.createdAt - a.createdAt,
  )[0]?.url;
  const portraitUrl =
    character.portraitUrl === undefined || character.portraitUrl === ""
      ? latestPortrait
      : character.portraitUrl;
  if (!portraitUrl) {
    throw new Error(`角色还没有定妆照：${characterId}`);
  }
  return portraitUrl;
}
