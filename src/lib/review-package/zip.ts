/* sequential-await: 按中央目录顺序逐个解压并逐条校验，失败即停 */
/**
 * 最小 ZIP 读写（FR-TM-02 评审包 / 项目包）：纯函数、不碰磁盘。
 *
 * 写侧只产 store（方法 0）条目，已压缩的图片不再二次压缩；读侧同时支持 store 与 deflate
 * （对方用系统压缩工具改完 `review.yaml` 后往往会被重新压成 deflate，解压走标准
 * `DecompressionStream("deflate-raw")`，不引第三方依赖）。路径在进包 / 出包两侧都做越界拒收。
 */
export type ZipEntry = {
  data: Uint8Array;
  /** 包内 POSIX 相对路径（不允许前导斜杠、`..` 段）。 */
  path: string;
};

const LOCAL_SIGNATURE = 0x04_03_4b_50;
const CENTRAL_SIGNATURE = 0x02_01_4b_50;
const EOCD_SIGNATURE = 0x06_05_4b_50;
const UTF8_FLAG = 0x08_00;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const ZIP_VERSION = 20;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 0 ? c >>> 1 : 0xed_b8_83_20 ^ (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(data: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

/** 包内路径合法性：POSIX 相对路径、无空段 / `.` / `..`、无反斜杠 / NUL / 前导斜杠。 */
export function isSafeZipPath(filePath: string): boolean {
  if (filePath === "" || filePath.startsWith("/") || filePath.includes("\\")) {
    return false;
  }
  if (filePath.includes("\u0000")) {
    return false;
  }
  const segments = filePath.split("/");
  return segments.every((segment) => {
    if (segment === "" || segment === "." || segment === ".." || segment.includes(":")) {
      return false;
    }
    return ![...segment].some((char) => {
      const codePoint = char.codePointAt(0) ?? 0;
      return codePoint < 0x20 || codePoint === 0x7f;
    });
  });
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function writeU16(view: DataView, offset: number, value: number): void {
  view.setUint16(offset, value, true);
}

function writeU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value >>> 0, true);
}

function dosDateTime(date: Date): { date: number; time: number } {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** 生成 store 模式的 ZIP；条目顺序与入参一致，重名路径直接报错（不静默覆盖）。 */
export function createZip(entries: ReadonlyArray<ZipEntry>, at: Date = new Date()): Uint8Array {
  const seen = new Set<string>();
  const prepared = entries.map((entry) => {
    if (!isSafeZipPath(entry.path)) {
      throw new Error(`ZIP 条目路径不合法：${entry.path}`);
    }
    if (seen.has(entry.path)) {
      throw new Error(`ZIP 条目路径重复：${entry.path}`);
    }
    seen.add(entry.path);
    const name = encoder.encode(entry.path);
    return { name, data: entry.data, crc: crc32(entry.data) };
  });
  const { date, time } = dosDateTime(at);
  let localSize = 0;
  let centralSize = 0;
  for (const item of prepared) {
    localSize += 30 + item.name.length + item.data.length;
    centralSize += 46 + item.name.length;
  }
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  const offsets: Array<number> = [];
  let offset = 0;
  for (const item of prepared) {
    offsets.push(offset);
    writeU32(view, offset, LOCAL_SIGNATURE);
    writeU16(view, offset + 4, ZIP_VERSION);
    writeU16(view, offset + 6, UTF8_FLAG);
    writeU16(view, offset + 8, METHOD_STORE);
    writeU16(view, offset + 10, time);
    writeU16(view, offset + 12, date);
    writeU32(view, offset + 14, item.crc);
    writeU32(view, offset + 18, item.data.length);
    writeU32(view, offset + 22, item.data.length);
    writeU16(view, offset + 26, item.name.length);
    writeU16(view, offset + 28, 0);
    out.set(item.name, offset + 30);
    out.set(item.data, offset + 30 + item.name.length);
    offset += 30 + item.name.length + item.data.length;
  }
  const centralStart = offset;
  prepared.forEach((item, index) => {
    writeU32(view, offset, CENTRAL_SIGNATURE);
    writeU16(view, offset + 4, ZIP_VERSION);
    writeU16(view, offset + 6, ZIP_VERSION);
    writeU16(view, offset + 8, UTF8_FLAG);
    writeU16(view, offset + 10, METHOD_STORE);
    writeU16(view, offset + 12, time);
    writeU16(view, offset + 14, date);
    writeU32(view, offset + 16, item.crc);
    writeU32(view, offset + 20, item.data.length);
    writeU32(view, offset + 24, item.data.length);
    writeU16(view, offset + 28, item.name.length);
    writeU16(view, offset + 30, 0);
    writeU16(view, offset + 32, 0);
    writeU16(view, offset + 34, 0);
    writeU16(view, offset + 36, 0);
    writeU32(view, offset + 38, 0);
    writeU32(view, offset + 42, offsets[index] ?? 0);
    out.set(item.name, offset + 46);
    offset += 46 + item.name.length;
  });
  writeU32(view, offset, EOCD_SIGNATURE);
  writeU16(view, offset + 4, 0);
  writeU16(view, offset + 6, 0);
  writeU16(view, offset + 8, prepared.length);
  writeU16(view, offset + 10, prepared.length);
  writeU32(view, offset + 12, centralSize);
  writeU32(view, offset + 16, centralStart);
  writeU16(view, offset + 20, 0);
  return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function findEocdOffset(view: DataView, length: number): number {
  const min = Math.max(0, length - 22 - 65_535);
  for (let i = length - 22; i >= min; i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIGNATURE) {
      return i;
    }
  }
  throw new Error("不是有效的 ZIP：找不到目录结束记录");
}

function decodeEntryData(compressed: Uint8Array, method: number): Promise<Uint8Array> | Uint8Array {
  if (method === METHOD_STORE) {
    return new Uint8Array(compressed);
  }
  if (method === METHOD_DEFLATE) {
    return inflateRaw(compressed);
  }
  throw new Error(`不支持的 ZIP 压缩方式：${method}`);
}

async function readCentralDirectoryEntry(
  view: DataView,
  bytes: Uint8Array,
  cursor: number,
): Promise<{ data: Uint8Array; name: string; nextCursor: number }> {
  if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== CENTRAL_SIGNATURE) {
    throw new Error("不是有效的 ZIP：中央目录条目损坏");
  }
  const flags = view.getUint16(cursor + 8, true);
  if ((flags & 0x00_01) !== 0) {
    throw new Error("不支持加密 ZIP");
  }
  const method = view.getUint16(cursor + 10, true);
  const crc = view.getUint32(cursor + 16, true);
  const compressedSize = view.getUint32(cursor + 20, true);
  const nameLength = view.getUint16(cursor + 28, true);
  const extraLength = view.getUint16(cursor + 30, true);
  const commentLength = view.getUint16(cursor + 32, true);
  const localOffset = view.getUint32(cursor + 42, true);
  const nameStart = cursor + 46;
  const nameEnd = nameStart + nameLength;
  if (nameEnd > bytes.length) {
    throw new Error("不是有效的 ZIP：条目名越界");
  }
  const name = decoder.decode(bytes.subarray(nameStart, nameEnd));
  if (!isSafeZipPath(name)) {
    throw new Error(`ZIP 条目路径不合法：${name}`);
  }
  if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
    throw new Error(`不是有效的 ZIP：条目 ${name} 的本地头损坏`);
  }
  const localNameLength = view.getUint16(localOffset + 26, true);
  const localExtraLength = view.getUint16(localOffset + 28, true);
  const dataStart = localOffset + 30 + localNameLength + localExtraLength;
  const dataEnd = dataStart + compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error(`不是有效的 ZIP：条目 ${name} 的数据越界`);
  }
  const data = await decodeEntryData(bytes.subarray(dataStart, dataEnd), method);
  if (data.length !== view.getUint32(cursor + 24, true) || crc32(data) !== crc) {
    throw new Error(`ZIP 条目校验失败：${name}`);
  }
  return { name, data, nextCursor: nameEnd + extraLength + commentLength };
}

/** 读取 ZIP（store / deflate）；路径越界、加密、未知压缩方式与截断一律抛错。 */
export async function readZip(bytes: Uint8Array): Promise<Map<string, Uint8Array>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocdOffset(view, bytes.length);
  const count = view.getUint16(eocd + 10, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  const maxAllowed = bytes.length - 22;
  if (centralOffset > maxAllowed) {
    throw new Error("不是有效的 ZIP：中央目录偏移越界");
  }
  const files = new Map<string, Uint8Array>();
  let cursor = centralOffset;
  for (let index = 0; index < count; index += 1) {
    const entry = await readCentralDirectoryEntry(view, bytes, cursor);
    files.set(entry.name, entry.data);
    cursor = entry.nextCursor;
  }
  return files;
}

export function textEntry(path: string, text: string): ZipEntry {
  return { path, data: encoder.encode(text) };
}

export function readTextEntry(files: Map<string, Uint8Array>, path: string): string | null {
  const data = files.get(path);
  return data === undefined ? null : decoder.decode(data);
}
