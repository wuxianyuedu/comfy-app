/**
 * `tests/ci-toolchain/*` 的共享夹具。
 *
 * 这些路径常量、三个动态模块绑定与几个纯函数 helper 原先住在单个
 * `ci-toolchain-selfcheck.test.ts`（2600+ 行）里；按 describe 组拆文件时抽到这里，
 * 避免同一段夹具在 8 份里各留一份（规范 §12.12）。
 *
 * 注意 `ROOT` 的层级：本文件在 `tests/helpers/`，仓库根要上溯两级。
 */
import type { ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

import { parseVersion } from "../../scripts/ci/ci-toolchain-selfcheck.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");

/** `platform` 是字符串字面量联合 —— 显式标注类型即可，不必写断言。 */
export const WIN32: NodeJS.Platform = "win32";

/** 浏览器那一层的直接导出（下载根两个 / 「已装就不装」/ 「到得了哪」）。 */
export const { PLAYWRIGHT_HOST_CANDIDATES: browserCandidates } =
  await import("../../scripts/ci/ci-toolchain-browser-reach.mjs");
export const {
  httpDownloadProbe,
  isReachableVerdict,
  playwrightDownloadRoots,
  playwrightHostsToTry,
  playwrightInstallHintFacts,
  playwrightOnly,
  playwrightProbeUrl,
  playwrightReachability,
} = await import("../../scripts/ci/ci-toolchain-browser.mjs");
/** 自取那一层（分片 + 续传 + 自己读 zip），见 `ci-toolchain-browser-fetch.mjs`。 */
export const {
  browserDirName,
  extractZipTo,
  fetchRangeToFile,
  fetchUrlResumable,
  FETCH_CHUNK_BACKOFF_MS,
} = await import("../../scripts/ci/ci-toolchain-browser-fetch.mjs");

export function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

/** 外来值先落 `unknown`，过这道守卫才谈读字段（不用类型断言）。 */
export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** 读 `package.json` 里的 `engines.node` —— 读不出来就当场红，别让下面那条对账静默空转。 */
export function readEnginesNode(pkg: unknown): string {
  if (!isRecord(pkg)) {
    throw new TypeError("package.json 不是对象");
  }
  const engines = pkg["engines"];
  if (!isRecord(engines)) {
    throw new TypeError("package.json 里没有 engines");
  }
  const node = engines["node"];
  if (typeof node !== "string") {
    throw new TypeError("package.json 里没有 engines.node");
  }
  return node;
}

/** 解析一个**一定读得出来**的版本（读不出来就当场红，别让下面几条静默空转）。 */
export function requireVersion(text: string) {
  const v = parseVersion(text);
  if (!v) {
    throw new Error(`解析不出版本：${text}`);
  }
  return v;
}

/**
 * 断言「探了哪条路径」用的**归一形态**（分隔符归一 + 折叠重复 + 小写）。
 * 被测脚本用平台 `path.join` 拼落点，期望值写死一侧只在那一侧宿主成立（本文件最初这么写，
 * 自托管 Windows 红了 6 条）；判的是「探了哪个落点」而非分隔符，而 `path.join` 拼期望只是把
 * 问题挪个位置 ⇒ 统一按归一后的正斜杠形态比。
 */
export function norm(p: string): string {
  return p
    .replaceAll("\\", "/")
    .replaceAll(/\/{2,}/g, "/")
    .toLowerCase();
}

/**
 * 造一个**最小可用**的 zip（只带一个条目），给「自己读 zip」那条判据当夹具。
 * 走 `node:zlib` 的 `deflateRawSync`（与实现的 `inflateRawSync` 对得上），不落二进制夹具进仓；
 * local header 与 central directory 都写全 —— 实现读 central directory，数据偏移须落在真 local header 上。
 */
export function makeZip(files: Array<{ data: Buffer; name: string }>): Buffer {
  const locals: Array<Buffer> = [];
  const centrals: Array<Buffer> = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const comp = deflateRawSync(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04_03_4b_50, 0);
    local.writeUInt16LE(20, 4); // 需要的版本
    local.writeUInt16LE(0, 6); // 旗标
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // 时间
    local.writeUInt16LE(0, 12); // 日期
    local.writeUInt32LE(crc32(f.data), 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra 长度
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02_01_4b_50, 0);
    central.writeUInt16LE(0x03_1e, 4); // made by Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10); // deflate
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc32(f.data), 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o10_0644 << 16) >>> 0, 38); // 外部属性（权限位在高 16 位）
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);

    offset += local.length + name.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06_05_4b_50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

/** 标准的 CRC-32（zip 用它校验每个条目）—— 只服务上面那个夹具。 */
export function crc32(buf: Buffer): number {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xed_b8_83_20 & -(c & 1));
    }
  }
  return ~c >>> 0;
}

/** 从一段源码里抠出「按平台二选一」的候选表（两份文本，逐项对账）。 */
export function candidatesInSource(text: string, constName: string): Array<string> {
  const block = new RegExp(`const ${constName}\\s*=\\s*([\\s\\S]*?);\\n`).exec(text)?.[1];
  if (block === undefined || block === "") {
    return [];
  }
  /* 只收**数组字面量里**的字符串：`process.platform === "win32"` 那句里的
   * `"win32"` 是平台判别式，不是候选名 —— 连它一起收就会把「候选表」多算一项。
   * `? [...] : [...]` 的出现顺序**不假定**，按顺序收，与
   * `pythonCandidates("win32")` + `("linux")` 的拼接对账即可。 */
  return [...block.matchAll(/\[(?<material>[^\]]*)\]/g)]
    .flatMap((m) => [...(m.groups?.["material"] ?? "").matchAll(/"(?<name>[^"]+)"/g)])
    .map((m) => m.groups?.["name"] ?? "");
}

/**
 * 静音的打印三件套 —— 只判行为、不判话术的那些用例用。收成函数而不是各处写 `() => {}`：
 * 空箭头会被 `no-empty-function` 判红，而这几条关心的是**起没起进程**，不是打了什么。
 */
export function silentPorts() {
  /* 用 `String` 当实现：它是**真调用**（不是空函数体），所以
   * `no-empty-function` 不会红，而这几条用例本来也不看打印。 */
  return { log: String, logError: String, section: String };
}

/**
 * **等一条来自子进程 stdout 的读数，并给它一个失败上限**。`expect.poll` 等的是**同一进程**里的值，
 * 而这里的读数不在本进程（父亲够不到子进程的 stdout）；故真时间不是「赌多久能成」而是失败上限 ——
 * `match`（`1` 号捕获组当结果）一命中就 `clearTimeout` 返回，上限只负责让「子进程压根没起来」有可读失败、不挂死用例。
 */
export async function firstStdoutMatch(
  child: ChildProcess,
  match: RegExp,
  { timeoutMs = 5000, what }: { timeoutMs?: number; what: string },
): Promise<string> {
  // sleep-ok: 等的是**子进程 stdout 推上来的那一行**（父亲够不到，`expect.poll` 也够不着跨进程的流），
  // 定时器只当「子进程压根没起来」的失败上限，命中即 clear。
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${what} 没在 ${timeoutMs}ms 内报出来 —— 这条用例的夹具坏了`));
    }, timeoutMs);
    let buffered = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      buffered += String(chunk);
      const m = match.exec(buffered);
      if (!m) {
        return;
      }
      clearTimeout(timer);
      resolve(m.groups?.["value"] ?? "");
    });
    child.on("error", (error: Error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
