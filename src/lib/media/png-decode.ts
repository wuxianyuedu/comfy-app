/**
 * 纯 JS PNG 解码（8bit 非隔行 RGB / RGBA / 灰度）：node:zlib 解压 + 逐行反滤波，
 * 不引原生图像依赖。消费方跨 Next server 与 workshop MCP 纯 Node 宿主，
 * 故按规范 §18.4 第三类登记为纯 Node 宿主，不挂 `server-only`。
 */
import { inflateSync } from "node:zlib";

/** 解码结果：像素按行存（RGB 或 RGBA，channels 1/3/4）。 */
export type DecodedPng = {
  channels: number;
  height: number;
  pixels: Uint8Array;
  width: number;
};

type PngHeader = { channels: number; height: number; stride: number; width: number };

/** PNG 签名（固定 8 字节）。 */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function hasPngSignature(buf: Uint8Array): boolean {
  if (buf.length < 8) {
    return false;
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if ((buf[i] ?? -1) !== PNG_SIGNATURE[i]) {
      return false;
    }
  }
  return true;
}

function channelsOf(colorType: number): number {
  if (colorType === 6) {
    return 4;
  }
  if (colorType === 2) {
    return 3;
  }
  if (colorType === 0) {
    return 1;
  }
  return 0;
}

function readPngHeader(buf: Uint8Array, view: DataView): PngHeader | null {
  if (!hasPngSignature(buf) || buf.length < 57) {
    return null;
  }
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  const bitDepth = buf[24];
  const interlace = buf[28];
  const channels = channelsOf(buf[25] ?? 255);
  if (width === 0 || height === 0 || bitDepth !== 8 || interlace !== 0 || channels === 0) {
    return null;
  }
  return { channels, height, stride: width * channels, width };
}

function collectIdat(buf: Uint8Array, view: DataView): Uint8Array | null {
  const idat: Array<Uint8Array> = [];
  let pos = 8;
  while (pos + 8 <= buf.length) {
    const len = view.getUint32(pos);
    const type = String.fromCharCode(
      buf[pos + 4] ?? 0,
      buf[pos + 5] ?? 0,
      buf[pos + 6] ?? 0,
      buf[pos + 7] ?? 0,
    );
    if (type === "IDAT") {
      idat.push(buf.subarray(pos + 8, pos + 8 + len));
    }
    if (type === "IEND") {
      break;
    }
    pos += 12 + len;
  }
  const total = idat.reduce((sum, chunk) => sum + chunk.length, 0);
  if (total === 0) {
    return null;
  }
  const compressed = new Uint8Array(total);
  let offset = 0;
  for (const chunk of idat) {
    compressed.set(chunk, offset);
    offset += chunk.length;
  }
  return compressed;
}

function inflateRaw(compressed: Uint8Array): Uint8Array | null {
  try {
    return inflateSync(compressed);
  } catch {
    return null;
  }
}

function paethPredictor(left: number, up: number, upLeft: number): number {
  const p = left + up - upLeft;
  const pa = Math.abs(p - left);
  const pb = Math.abs(p - up);
  const pc = Math.abs(p - upLeft);
  if (pa <= pb && pa <= pc) {
    return left;
  }
  return pb <= pc ? up : upLeft;
}

function unfilterByte(
  filter: number,
  value: number,
  left: number,
  up: number,
  upLeft: number,
): number {
  if (filter === 1) {
    return (value + left) & 0xff;
  }
  if (filter === 2) {
    return (value + up) & 0xff;
  }
  if (filter === 3) {
    return (value + ((left + up) >> 1)) & 0xff;
  }
  if (filter === 4) {
    return (value + paethPredictor(left, up, upLeft)) & 0xff;
  }
  return value;
}

function unfilterRows(raw: Uint8Array, header: PngHeader): Uint8Array | null {
  const { channels, height, stride, width } = header;
  if (raw.length < (stride + 1) * height) {
    return null;
  }
  const pixels = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y++) {
    const srcStart = y * (stride + 1);
    const filter = raw[srcStart] ?? 0;
    const outStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? (pixels[outStart + x - channels] ?? 0) : 0;
      const up = y > 0 ? (pixels[outStart - stride + x] ?? 0) : 0;
      const upLeft = x >= channels && y > 0 ? (pixels[outStart - stride + x - channels] ?? 0) : 0;
      const value = raw[srcStart + 1 + x] ?? 0;
      pixels[outStart + x] = unfilterByte(filter, value, left, up, upLeft);
    }
  }
  return pixels;
}

/** 解析 PNG：返回像素；不支持的形态（16bit / 调色板 / 隔行 / 非 PNG）返回 null。 */
export function decodePng(buf: Uint8Array): DecodedPng | null {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const header = readPngHeader(buf, view);
  if (header === null) {
    return null;
  }
  const compressed = collectIdat(buf, view);
  if (compressed === null) {
    return null;
  }
  const raw = inflateRaw(compressed);
  if (raw === null) {
    return null;
  }
  const pixels = unfilterRows(raw, header);
  if (pixels === null) {
    return null;
  }
  return { channels: header.channels, height: header.height, pixels, width: header.width };
}
