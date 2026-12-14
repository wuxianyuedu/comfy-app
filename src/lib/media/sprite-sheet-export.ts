/**
 * 精灵图序列帧导出（规范 18：纯浏览器工具，无 React / 无服务端依赖）。
 *
 * 对齐 Aseprite / Unity Flipbook / Unreal Niagara SubUV：一张精灵图 + 一份
 * JSON 元数据。ZIP 用最小 STORE 实现（PNG 本身已压缩），避免为导出引入
 * 第三方依赖；跨域图片无法读 canvas 时明确失败，不产空包。
 */

export type SpriteSheetExportInput = {
  columns: number;
  fps: number;
  loop: boolean;
  name: string;
  rows: number;
  src: string;
};

export type SpriteSheetFrameMetadata = {
  durationMs: number;
  filename: string;
  index: number;
};

export type SpriteSheetMetadata = {
  columns: number;
  durationMs: number;
  formatVersion: 1;
  fps: number;
  frameCount: number;
  frames: Array<SpriteSheetFrameMetadata>;
  image: string;
  loop: boolean;
  name: string;
  rows: number;
};

type ZipEntry = { data: Uint8Array; name: string };

function safeStem(name: string): string {
  return name.replaceAll(/[\\/:*?"<>|]/g, "-").trim() || "effect";
}

export function buildSpriteSheetMetadata(input: {
  columns: number;
  fps: number;
  loop: boolean;
  name: string;
  rows: number;
}): SpriteSheetMetadata {
  const columns = Math.max(1, Math.floor(input.columns));
  const rows = Math.max(1, Math.floor(input.rows));
  const fps = Math.max(1, Math.floor(input.fps));
  const frameCount = columns * rows;
  const frameDurationMs = Math.round(1000 / fps);
  const stem = safeStem(input.name);
  return {
    columns,
    durationMs: frameCount * frameDurationMs,
    formatVersion: 1,
    frameCount,
    frames: Array.from({ length: frameCount }, (_, index) => ({
      durationMs: frameDurationMs,
      filename: `frames/frame-${String(index + 1).padStart(4, "0")}.png`,
      index: index + 1,
    })),
    fps,
    image: `${stem}-sprite-sheet.png`,
    loop: input.loop,
    name: input.name,
    rows,
  };
}

function crc32(data: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xed_b8_83_20 : 0);
    }
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function u16(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff]);
}

function u32(value: number): Uint8Array {
  return new Uint8Array([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

function concat(chunks: ReadonlyArray<Uint8Array>): Uint8Array {
  const size = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** 最小 ZIP STORE 打包；flags 0x0800 = UTF-8 文件名。 */
export function createZip(entries: ReadonlyArray<ZipEntry>): Blob {
  const encoder = new TextEncoder();
  const localChunks: Array<Uint8Array> = [];
  const centralChunks: Array<Uint8Array> = [];
  let centralOffset = 0;

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = concat([
      u32(0x04_03_4b_50),
      u16(20),
      u16(0x08_00),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(size),
      u32(size),
      u16(name.length),
      u16(0),
      name,
      entry.data,
    ]);
    localChunks.push(local);
    centralChunks.push(
      concat([
        u32(0x02_01_4b_50),
        u16(20),
        u16(20),
        u16(0x08_00),
        u16(0),
        u16(0),
        u16(0),
        u32(crc),
        u32(size),
        u32(size),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(centralOffset),
        name,
      ]),
    );
    centralOffset += local.length;
  }

  const central = concat(centralChunks);
  const end = concat([
    u32(0x06_05_4b_50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.length),
    u32(centralOffset),
    u16(0),
  ]);
  const bytes = concat([...localChunks, central, end]);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Blob([buffer], { type: "application/zip" });
}

async function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined") {
      reject(new Error("当前环境不支持图片解码"));
      return;
    }
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      resolve(image);
    };
    image.onerror = () => {
      reject(new Error("无法加载精灵图，请检查图片地址或跨域设置"));
    };
    image.src = src;
  });
}

async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("PNG 编码失败"));
      }
    }, "image/png");
  });
}

async function sliceFrames(
  src: string,
  columns: number,
  rows: number,
): Promise<Array<{ blob: Blob; filename: string }>> {
  const image = await loadImage(src);
  const frameWidth = Math.floor(image.naturalWidth / columns);
  const frameHeight = Math.floor(image.naturalHeight / rows);
  if (frameWidth <= 0 || frameHeight <= 0) {
    throw new Error("精灵图尺寸小于网格，无法切片");
  }
  const canvases = Array.from({ length: columns * rows }, (_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    const canvas = document.createElement("canvas");
    canvas.width = frameWidth;
    canvas.height = frameHeight;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("当前环境不支持 Canvas 2D");
    }
    try {
      context.drawImage(
        image,
        column * frameWidth,
        row * frameHeight,
        frameWidth,
        frameHeight,
        0,
        0,
        frameWidth,
        frameHeight,
      );
    } catch {
      throw new Error("无法读取精灵图像素，跨域图片可能未允许 CORS");
    }
    return canvas;
  });
  const blobs = await Promise.all(canvases.map((canvas) => canvasToBlob(canvas)));
  return blobs.map((blob, index) => ({
    blob,
    filename: `frames/frame-${String(index + 1).padStart(4, "0")}.png`,
  }));
}

export async function exportSpriteSheetSequence(input: SpriteSheetExportInput): Promise<{
  metadata: SpriteSheetMetadata;
  zip: Blob;
}> {
  const metadata = buildSpriteSheetMetadata(input);
  const frames = await sliceFrames(input.src, metadata.columns, metadata.rows);
  const encoder = new TextEncoder();
  const entries = await Promise.all(
    frames.map(async (frame) => ({
      data: new Uint8Array(await frame.blob.arrayBuffer()),
      name: frame.filename,
    })),
  );
  entries.push({
    data: encoder.encode(JSON.stringify(metadata, null, 2)),
    name: "metadata.json",
  });
  return { metadata, zip: createZip(entries) };
}
