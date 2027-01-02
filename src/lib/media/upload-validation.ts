/**
 * 上传文件的服务端内容校验：声明的 MIME、文件名后缀与文件内容（魔数 / 文本形态）必须一致。
 *
 * 三个上传端点（素材库 / 配乐 / ComfyUI input）共用这一份判据；落盘扩展名只从已校验
 * 的 MIME 经 `extForMime` 推导，不采用客户端文件名后缀。SVG / HTML / JS 等主动内容
 * 一律拒绝，防止其进入同源可访问的产物目录。
 */
import { extForMime, extOfPath, sniffContentType } from "./mime-ext";

export type UploadValidationInput = {
  allowedMime: ReadonlySet<string>;
  bytes: Uint8Array;
  declaredMime: string;
  fileName: string;
};

export type UploadValidationResult =
  | { ext: string; mime: string; ok: true }
  | { ok: false; reason: string };

const ACTIVE_EXT_RE = /^(?:svgz?|html?|xhtml|xml|js|mjs|cjs|jsx|tsx?|php|jsp|aspx?)$/i;
const ACTIVE_MARKUP_RE = /^\uFEFF?\s*(?:<\?xml|<!doctype\s+html|<html|<svg|<script)\b/i;
const OLE_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP_MIMES = new Set([
  "application/zip",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);
const OLE_MIMES = new Set([
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);
const TEXT_MIMES = new Set(["application/json", "text/markdown", "text/plain"]);
const EXT_ALIASES: Record<string, ReadonlyArray<string>> = {
  "audio/mp4": ["mp4"],
  "audio/ogg": ["oga"],
  "image/jpeg": ["jpeg"],
  "text/markdown": ["markdown"],
  "video/mp4": ["m4v"],
  "video/x-matroska": ["webm"],
};

function normalizeMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function matchesBytes(head: Uint8Array, offset: number, expected: ReadonlyArray<number>): boolean {
  if (head.length < offset + expected.length) {
    return false;
  }
  return expected.every((byte, index) => head[offset + index] === byte);
}

function asciiAt(head: Uint8Array, offset: number, text: string): boolean {
  return matchesBytes(
    head,
    offset,
    [...text].map((char) => char.charCodeAt(0)),
  );
}

function hasZipMagic(bytes: Uint8Array): boolean {
  return (
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x03, 0x04]) ||
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x05, 0x06]) ||
    matchesBytes(bytes, 0, [0x50, 0x4b, 0x07, 0x08])
  );
}

function detectBinaryMime(bytes: Uint8Array): string | null {
  const sniffed = sniffContentType(bytes);
  if (sniffed !== null) {
    return sniffed;
  }
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "AVI ")) {
    return "video/x-msvideo";
  }
  if (asciiAt(bytes, 0, "%PDF-")) {
    return "application/pdf";
  }
  if (hasZipMagic(bytes)) {
    return "application/zip";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) {
    return "audio/aac";
  }
  return null;
}

function decodedText(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    /* 非法 UTF-8 字节序列：返回 null 由调用方按「不是文本」拒绝 */
    return null;
  }
}

function validateTextMime(mime: string, bytes: Uint8Array): string | null {
  const text = decodedText(bytes);
  if (text === null) {
    return "文本内容不是有效的 UTF-8";
  }
  if (text.includes("\u0000")) {
    return "文本内容包含非法控制字符";
  }
  if (ACTIVE_MARKUP_RE.test(text)) {
    return "出于安全原因，SVG/HTML/JS 等主动内容不可上传";
  }
  if (mime === "application/json") {
    try {
      JSON.parse(text);
    } catch {
      /* JSON 解析失败：拒绝非法 JSON，避免声明的类型与内容不一致 */
      return "JSON 内容解析失败";
    }
  }
  return null;
}

function validateDocumentMime(mime: string, bytes: Uint8Array): string | null {
  if (mime === "image/svg+xml") {
    return "出于安全原因，SVG/HTML/JS 等主动内容不可上传";
  }
  if (TEXT_MIMES.has(mime)) {
    return validateTextMime(mime, bytes);
  }
  if (mime === "application/pdf") {
    return asciiAt(bytes, 0, "%PDF-") ? null : "文件内容与声明的 PDF 类型不一致";
  }
  if (ZIP_MIMES.has(mime)) {
    return hasZipMagic(bytes) ? null : "文件内容与声明的压缩 / 文档类型不一致";
  }
  if (OLE_MIMES.has(mime)) {
    return matchesBytes(bytes, 0, OLE_MAGIC) ? null : "文件内容与声明的文档类型不一致";
  }
  return "不支持的文件类型";
}

function audioMatches(declared: string, detected: string): boolean {
  if (declared === detected) {
    return true;
  }
  if ((declared === "audio/wav" || declared === "audio/x-wav") && detected === "audio/wav") {
    return true;
  }
  if (
    (declared === "audio/mp4" || declared === "audio/x-m4a") &&
    (detected === "audio/mp4" || detected === "video/mp4")
  ) {
    return true;
  }
  return false;
}

function validateMediaMime(mime: string, bytes: Uint8Array): string | null {
  const detected = detectBinaryMime(bytes);
  if (mime.startsWith("image/")) {
    return detected === mime ? null : "文件内容与声明的图片类型不一致";
  }
  if (mime.startsWith("video/")) {
    if (detected === mime || (mime === "video/x-matroska" && detected === "video/webm")) {
      return null;
    }
    return "文件内容与声明的视频类型不一致";
  }
  if (mime.startsWith("audio/")) {
    return detected !== null && audioMatches(mime, detected)
      ? null
      : "文件内容与声明的音频类型不一致";
  }
  return validateDocumentMime(mime, bytes);
}

function extensionMatches(mime: string, clientExt: string): boolean {
  const canonical = extForMime(mime);
  if (canonical === null) {
    return false;
  }
  return clientExt === canonical || (EXT_ALIASES[mime] ?? []).includes(clientExt);
}

/** 校验一次上传：MIME 在调用方白名单内、后缀不冒充、内容魔数与声明一致。 */
export function validateUploadedFile(input: UploadValidationInput): UploadValidationResult {
  const mime = normalizeMime(input.declaredMime);
  if (!input.allowedMime.has(mime)) {
    return { ok: false, reason: "不支持的文件类型" };
  }
  const clientExt = extOfPath(input.fileName);
  if (clientExt !== "" && ACTIVE_EXT_RE.test(clientExt)) {
    return { ok: false, reason: "出于安全原因，SVG/HTML/JS 等主动内容不可上传" };
  }
  const ext = extForMime(mime);
  if (ext === null) {
    return { ok: false, reason: "不支持的文件类型" };
  }
  if (clientExt !== "" && !extensionMatches(mime, clientExt)) {
    return { ok: false, reason: "文件名后缀与文件类型不一致" };
  }
  const contentError = validateMediaMime(mime, input.bytes);
  if (contentError !== null) {
    return { ok: false, reason: contentError };
  }
  return { ext, mime, ok: true };
}
