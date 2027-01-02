// ── 「运行期哪些文件被改过」的扫描与比对（`/api/update-check` 的判据本体）──────
//
// 为什么从路由文件里抽出来：判据要能被**执行**（用例能造一棵夹具树、改内容、
// 钉 mtime 再比对），而路由的 `REPO_ROOT` 是模块加载期算的 `process.cwd()`，
// 判据埋在那里只剩「源码文本断言」一条路。
//
// 判脏只认**内容 sha256**：`touch` 一个没改过的文件、`git checkout` 换回旧版本、
// 同一秒内的等长改写，时间戳都会给出与事实相反的结论。单文件哈希那一格在
// `~/lib/shell/shell-inputs-hash.server`，与 `scripts/launcher-core/shell-inputs.mjs`
// （壳时效判据那份）同一条纪律：两处都只认字节。
//
// 全程 `fs.promises`：本路由被前端每 30s 轮询，`src-tauri/` 的
// 文件数随仓库增长——同步 `readdirSync`/`statSync` 的每一次都是对单事件循环的
// 直接占用，异步版走线程池，不再阻塞包括探活在内的其它请求。
import type fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";

import { toDisplayPath } from "~/lib/path-display";
import { hashFileContent } from "~/lib/shell/shell-inputs-hash.server";

/** 改完需「重编壳」才生效：编译期内嵌进二进制的源与配置。 */
export const RECOMPILE_ROOTS: Array<string> = [
  "src-tauri",
  "tauri.conf.json",
  "public/splash.html",
];
/** 改完需「重启 dev server」才生效：运行期由 dev server / 启动器读取。 */
export const RESTART_ROOTS: Array<string> = [
  ".env",
  "pnpm-workspace.yaml",
  "package.json",
  "pnpm-lock.yaml",
];
/** 递归时跳过的目录：编译产物 / 依赖，改动不应算「源码更新」。 */
const SKIP_DIRS = new Set(["target", "node_modules", ".next"]);

/** 一份文件的指纹 = 内容 sha256（64 位十六进制）；读不到记 `"missing"`。 */
export type FileFingerprint = string;

/** 一组根的扫描结果：相对路径 → 指纹。 */
export type GroupFingerprints = Map<string, FileFingerprint>;

/** 一组根（文件或目录）当前的指纹表，相对 `root` 用展示路径（正斜杠、无前导 `./`）。 */
export async function scanGroup(roots: Array<string>, root: string): Promise<GroupFingerprints> {
  const maps = await Promise.all(roots.map((rel) => scanRoot(rel, root)));
  const map: GroupFingerprints = new Map();
  for (const part of maps) {
    for (const [rel, fp] of part) {
      map.set(rel, fp);
    }
  }
  return map;
}

/** 单个根（文件或目录）展开成指纹表；文件并发取。 */
async function scanRoot(rel: string, root: string): Promise<GroupFingerprints> {
  const map: GroupFingerprints = new Map();
  const abs = path.join(root, rel);
  let st: fs.Stats;
  try {
    st = await fsp.stat(abs);
  } catch {
    map.set(rel, "missing");
    return map;
  }
  if (!st.isDirectory()) {
    map.set(rel, (await fingerprintOf(abs)) ?? "missing");
    return map;
  }
  const files = await walkFiles(abs);
  const fingerprints = await Promise.all(files.map((f) => fingerprintOf(f)));
  for (const [i, f] of files.entries()) {
    map.set(toDisplayPath(f, root), fingerprints.at(i) ?? "missing");
  }
  return map;
}

/** 读一份文件的内容指纹；读不到（缺失 / 权限 / 不是文件）回 null。 */
async function fingerprintOf(abs: string): Promise<FileFingerprint | null> {
  let st: fs.Stats;
  try {
    st = await fsp.stat(abs);
  } catch {
    return null;
  }
  if (!st.isFile()) {
    return null;
  }
  return await hashFileContent(abs);
}

/** 递归收集目录下的文件绝对路径（子目录并发展开，等待全部落定后按序拼回）。 */
async function walkFiles(dirAbs: string): Promise<Array<string>> {
  let entries: Array<fs.Dirent>;
  try {
    entries = await fsp.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return [];
  }
  const nested = await Promise.all(
    entries.map(async (e) => {
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) {
          return [];
        }
        return walkFiles(path.join(dirAbs, e.name));
      }
      return e.isFile() ? [path.join(dirAbs, e.name)] : [];
    }),
  );
  const out: Array<string> = [];
  for (const part of nested) {
    out.push(...part);
  }
  return out;
}

/**
 * 与基线比对：新增的、内容变了的、被删的（基线里有本次没有）都算「这一组脏了」。
 * `base` 缺席（首轮）时视为「无变化」—— 基线由调用方在这一轮扫完后再定格。
 *
 * 与 `diffGroup` 分开：路由会缓存指纹（同一窗口内不重扫），脏态仍要拿当前基线现算
 * —— 比对这一步是纯函数，两处共用同一份实现，别再抄一遍。
 */
export function compareGroup(
  current: GroupFingerprints,
  base: GroupFingerprints | undefined,
): { dirty: boolean; files: Array<string> } {
  if (!base) {
    return { dirty: false, files: [] };
  }
  const files: Array<string> = [];
  for (const [rel, fp] of current) {
    if (base.get(rel) !== fp) {
      files.push(rel);
    }
  }
  for (const rel of base.keys()) {
    if (!current.has(rel)) {
      files.push(rel);
    }
  }
  files.sort();
  return { dirty: files.length > 0, files };
}

/**
 * 扫描 + 比对一步到位（首轮只建档：`dirty` 恒 false，基线由调用方定格）。
 */
export async function diffGroup(
  roots: Array<string>,
  base: GroupFingerprints | undefined,
  root: string,
): Promise<{ current: GroupFingerprints; dirty: boolean; files: Array<string> }> {
  const current = await scanGroup(roots, root);
  return { current, ...compareGroup(current, base) };
}
