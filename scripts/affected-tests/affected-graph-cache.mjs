/**
 * affected-graph-cache.mjs —— 「受影响用例」静态 import 图的磁盘缓存。
 *
 * 为什么要有它：判决链每次起一遍 `buildImportedBy()`，把 `src/` `tests/` `scripts/`
 * `tools/` 下几千份文件全读一遍、逐份过 TypeScript 预处理扫描器 + 剥注释（本机实测
 * 2.8s / 5312 个节点），而这份图在两次提交之间**几乎不变** —— `pnpm gates:which`
 * 只是导航：对着一个文件的改动答「该跑哪份用例」，却要先把整张图重算一遍才说话。
 *
 * 失效口径：**内容指纹**（每条路径 + 它此刻的文本做 sha256），不是 mtime、不是 commit。
 * 指纹本身只多花一次读盘（实测 79ms，相对建图的 2.8s 可忽略），换来的是不会把
 * 「mtime 没变但内容变了」或「切了个 commit 又切回来」读成缓存命中；缓存里另记
 * `CACHE_VERSION`，图的形状（键名 / 判据）一变就整体作废，不必靠人记着清。
 *
 * 落点 `node_modules/.cache/`：已被 gitignore，随 job 目录一起消失；没有 `node_modules`
 * （干净检出、未装依赖）时**直接不缓存**，回落现建图 —— 拿不到落点不是故障。
 *
 * 缓存只省「怎么算出来的」，不碰「算出了什么」：命中与现建给出的图逐项相同，
 * 判决链一个字不改（口径在 `affected-tests.mjs` 的文件头）。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { buildImportedBy } from "./affected-tests-parts.mjs";

const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");

/** 缓存形状版本：图的结构 / 序列化格式一变就抬它，旧文件自然作废。 */
export const CACHE_VERSION = 1;

/** 缓存目录（相对检出根）：`node_modules/.cache` 已在 gitignore 面里。 */
export const CACHE_DIR_REL = ["node_modules", ".cache", "comfy-affected-graph"];

/** 缓存文件名前缀（同一目录只留一份，写新的先清旧的）。 */
const FILE_PREFIX = "graph-";

/**
 * 缓存目录的绝对路径。
 * @param {string} [root]
 * @returns {string}
 */
export function graphCacheDir(root = ROOT) {
  return path.join(root, ...CACHE_DIR_REL);
}

/**
 * 只有 `node_modules` 已在场才给缓存目录 —— **不许为缓存造出 `node_modules/`**：
 * 一份干净检出里那个目录不在，凭空 mkdir 一个出来会让「依赖装没装」的读数变成谎话
 * （`pnpm deps:guard` 与 `check:deps-freshness` 都读它）。
 *
 * @param {string} root 检出根
 * @returns {string | null}
 */
export function graphCacheDirFor(root) {
  if (!fs.existsSync(path.join(root, "node_modules"))) {
    return null;
  }
  return graphCacheDir(root);
}

/**
 * 内容指纹：路径 + 文本逐个进 sha256（读不到的路径记一个哨兵，不进空串 —— 「空文件」
 * 与「读不到」在指纹里必须是两件事）。
 * @param {Iterable<string>} nodes
 * @param {(rel: string) => string | null} readTextOf
 * @returns {string}
 */
export function graphFingerprint(nodes, readTextOf) {
  const hash = crypto.createHash("sha256");
  hash.update(`v${CACHE_VERSION}\n`);
  for (const rel of nodes) {
    hash.update(rel);
    hash.update("\0");
    const text = readTextOf(rel);
    hash.update(text === null ? "\u0000<missing>" : text);
    hash.update("\n");
  }
  return hash.digest("hex");
}

/**
 * 把图序列化成可落盘的形状（Map / Set 转数组）。
 * @param {{importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}} graph
 * @param {string} fingerprint 内容指纹（读回来要比对自己的那一份，不符即作废）
 * @returns {{version: number, fingerprint: string, importedBy: Array<[string, string[]]>, codeTexts: Array<[string, string]>, declaredBy: Array<[string, string[]]>}}
 */
export function serializeGraph(graph, fingerprint) {
  const pairs = (/** @type {Map<string, Set<string>>} */ map) =>
    [...map].map(([key, value]) => /** @type {[string, string[]]} */ ([key, [...value]]));
  return {
    version: CACHE_VERSION,
    fingerprint,
    importedBy: pairs(graph.importedBy),
    codeTexts: [...graph.codeTexts],
    declaredBy: pairs(graph.declaredBy),
  };
}

/**
 * 反序列化回 Map / Set 形状；形状不对（缺键 / 版本不符）返回 null —— 那是「缓存没读到」，
 * 不是「图是空的」，调用方据此回落现建图。
 * @param {unknown} parsed
 * @param {string} fingerprint
 * @returns {{importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>} | null}
 */
export function deserializeGraph(parsed, fingerprint) {
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (parsed);
  if (obj["version"] !== CACHE_VERSION || obj["fingerprint"] !== fingerprint) {
    return null;
  }
  const importedBy = obj["importedBy"];
  const codeTexts = obj["codeTexts"];
  const declaredBy = obj["declaredBy"];
  if (!Array.isArray(importedBy) || !Array.isArray(codeTexts) || !Array.isArray(declaredBy)) {
    return null;
  }
  return {
    importedBy: new Map(importedBy.map(([k, v]) => [String(k), new Set(v)])),
    codeTexts: new Map(codeTexts.map(([k, v]) => [String(k), String(v)])),
    declaredBy: new Map(declaredBy.map(([k, v]) => [String(k), new Set(v)])),
  };
}

/**
 * 读缓存：命中返回图，没有 / 读坏了 / 指纹不符回 null。
 * @param {{cacheDir: string, fingerprint: string}} input
 * @returns {{graph: {importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}, file: string} | null}
 */
export function readGraphCache({ cacheDir, fingerprint }) {
  const file = path.join(cacheDir, `${FILE_PREFIX}${fingerprint.slice(0, 24)}.json`);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    // catch-ignore: 缓存文件不存在是常态（首次跑 / 已清理），由现建图兜底
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // catch-ignore: 缓存被截断或写坏，按未命中处理并由下一次写覆盖
    return null;
  }
  const graph = deserializeGraph(parsed, fingerprint);
  return graph === null ? null : { graph, file };
}

/**
 * 写缓存：同一目录只留这一份（旧指纹的文件顺手删掉，单份约 27MB，不能攒）。
 * 写不进去（目录不存在 / 只读）回 false —— 缓存是加速件，不是判据。
 * @param {{cacheDir: string, fingerprint: string, graph: {importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}}} input
 * @returns {boolean}
 */
export function writeGraphCache({ cacheDir, fingerprint, graph }) {
  const file = path.join(cacheDir, `${FILE_PREFIX}${fingerprint.slice(0, 24)}.json`);
  try {
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(serializeGraph(graph, fingerprint)), "utf8");
  } catch {
    // catch-ignore: 缓存写不进去（只读检出 / 磁盘满），下次重算即可，不影响判决
    return false;
  }
  for (const name of fs.readdirSync(cacheDir)) {
    if (name !== path.basename(file) && name.startsWith(FILE_PREFIX)) {
      try {
        fs.rmSync(path.join(cacheDir, name), { force: true });
      } catch {
        // catch-ignore: 旧缓存删不掉只是多占磁盘，不影响本次读数
      }
    }
  }
  return true;
}

/**
 * 拿一张图：先看缓存，未命中就现建并落盘。
 *
 * @param {{nodes: Iterable<string>, readTextOf: (rel: string) => string | null,
 *   cacheDir?: string | null, build: (nodes: Iterable<string>, readTextOf: (rel: string) => string | null) => any}} input 入参（`build` 是现建图那一跳）
 *   `nodes` 必须在两次调用之间稳定排序（同一批输入两次给出同一指纹）；`cacheDir` 传 null 表示不缓存。
 * @returns {{graph: {importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}, cached: boolean}}
 */
export function loadImportedByCached({ nodes, readTextOf, cacheDir, build }) {
  const list = [...nodes];
  const fingerprint = graphFingerprint(list, readTextOf);
  if (typeof cacheDir === "string" && cacheDir !== "") {
    const hit = readGraphCache({ cacheDir, fingerprint });
    if (hit !== null) {
      return { graph: hit.graph, cached: true };
    }
  }
  const graph = build(list, readTextOf);
  if (typeof cacheDir === "string" && cacheDir !== "") {
    writeGraphCache({ cacheDir, fingerprint, graph });
  }
  return { graph, cached: false };
}

/**
 * 判决链要的那一张图：从 `collectInputs()` 的产物取节点、走缓存、未命中再现建。
 *
 * 建图是这条链最贵的一步（本机实测 5312 个节点约 2.8s），而 `gates:which` 只是导航 ——
 * 缓存按内容指纹失效，命中与现建的图逐项相同，判决链一个字不改。
 *
 * 这层薄接线住在这里而不是调用点：`affected-tests.mjs` 贴着 R5 推荐线（只许降不许升），
 * 而它只是「哪几份文件算节点 + 缓存目录拿不到就不缓存」两句 —— 节点口径与
 * `collectInputs()` 同源（`testFiles` 与 `sourceFiles` 两块），`build` 的唯一出处仍是
 * `affected-tests-parts.mjs` 的 `buildImportedBy`。
 *
 * @param {{testFiles: string[], sourceFiles: string[]}} inputs `collectInputs()` 的产物
 * @param {(rel: string) => string | null} readTextOf 读文本（与建图那一跳同一份）
 * @param {string} [root] 检出根
 * @returns {{importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}}
 */
export function graphForFace(inputs, readTextOf, root = ROOT) {
  return loadImportedByCached({
    nodes: [...inputs.sourceFiles, ...inputs.testFiles],
    readTextOf,
    cacheDir: graphCacheDirFor(root),
    build: (nodes, rt) => buildImportedBy(new Set(nodes), rt),
  }).graph;
}
