import path from "node:path";
import ts from "typescript";
import { addDeclaredSources } from "./affected-graph.mjs";
import { stripComments } from "../tw4/tw4-scan-core.mjs";

/** @typedef {{test: (rel: string) => boolean, why: string}} WideTrigger */

/** @typedef {{mode: "subset" | "all", tests: string[], reasons: Record<string, string | undefined>}} Resolution */

/**
 * 与 `vitest.config.ts` 的 `include` 同一口径；漂移由 `tests/affected-tests.test.ts` 盯着。
 * @param {string} rel
 * @returns {boolean}
 */
export function isTestPath(rel) {
  return (rel.startsWith("src/") || rel.startsWith("tests/")) && /\.test\.tsx?$/.test(rel);
}

/** import 说明符不带扩展名，按候选逐个试（含目录形式的 barrel）。 */
export const EXT_CANDIDATES = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.mjs",
];

/**
 * 把一条 import 说明符解析成仓库内相对路径的候选集合。
 * 别名 `~/` `@/` → `src/`；相对路径按**引用方所在文件**解析；裸包名返回空。
 * @param {string} spec
 * @param {string} fromFile
 * @returns {string[]}
 */
export function specCandidates(spec, fromFile) {
  const clean = spec.split("?")[0];
  if (!clean) {
    return [];
  }
  let base;
  if (clean === "~" || clean === "@") {
    base = "src";
  } else if (clean.startsWith("~/") || clean.startsWith("@/")) {
    base = `src/${clean.slice(2)}`;
  } else if (clean.startsWith("./") || clean.startsWith("../")) {
    const fromDir = fromFile ? path.posix.dirname(fromFile) : ".";
    base = path.posix.normalize(path.posix.join(fromDir, clean));
  } else {
    return [];
  }
  return EXT_CANDIDATES.map((ext) => base + ext);
}

/** `vi.mock` / `jest.mock` 的说明符：`preProcessFile` 只认 import/require/export
 *  这几类语法，测试里的模块替身不在它那份结果里，所以这一条单独补。 */
export const MOCK_RE = /(?:vi|jest)\.mock\s*\(\s*["'](?<specifier>[^"'\n]+)["']/g;

/** `export * as ns from "x"`：扫描器对这一形态不报（实测 TS 6.0.3），而它确实是
 *  一条转出口 —— 漏了就是「闭包算少了」那一侧，单独补一条。 */
export const EXPORT_NS_RE =
  /\bexport\s+(?:type\s+)?\*\s+as\s+[\w$]+\s+from\s*["'](?<specifier>[^"'\n]+)["']/g;

/** JSDoc 里的类型引用 `import("x")`（`@param {import("…").T}` / `@type {import("…")}`）：
 *  扫描器只按 JS 语法走，注释不在它的结果里；而这类引用**是真的依赖** —— tsc 与
 *  typedoc 都沿它解析类型（`scripts/lockfile/lock-diff.d.mts` 就是 typedoc 输入面闭包
 *  里唯一一条靠它进图的文件）。所以按「落在注释里」把它补回来。 */
export const TYPE_IMPORT_RE = /\bimport\s*\(\s*["'](?<specifier>[^"'\n]+)["']\s*\)/g;

/**
 * 一份源码静态引用到的模块（候选路径集合，含 barrel 的 `dir/index.*` 形态）。
 *
 * 说明符由 TypeScript 的**预处理扫描器**（`ts.preProcessFile`）给出：它按词法走
 * 文件，字符串与模板串里「长得像 import」的那一段不算引用，静态 / 动态 `import()` /
 * `require` / `export {…} from` / `export * from` 全覆盖。用正则抓这一段会连
 * **夹具字符串**一起算成依赖（相关记录：一份门禁自测把源码样例写成字符串，
 * 于是改样例里提到的那份模块就把整份重档自测拉进无关提交的受影响面）。
 *
 * 扫描器没覆盖的三种形态各补一条规则：`vi.mock` 的模块替身、`export * as ns from`、
 * 以及 JSDoc 里的类型引用 `import("…")`（前两条跑在**剥注释之后**的文本上，第三条
 * 反过来只认注释里那一份）。已知边界：字符串里**逐字**写出前两种形态时仍会被算成
 * 依赖（扫描器管不到它们，剥注释也只剥真的注释）—— 偏「多跑几份」而不是「少跑」，
 * 全仓实测只出现在自测夹具里。
 *
 * **导出的理由**：`scripts/docs/docs-api-input-closure.mjs` 要算 typedoc 输入面的
 * 传递闭包，而它需要的正是这同一份说明符解析 —— 抄第二份正则就会漂（§12.12 / §12.18），
 * 而漂的形态恰好是「闭包算少了 ⇒ 收窄面判窄 ⇒ 静默漏判」。
 *
 * @param {string} text
 * @param {string} fromFile
 * @returns {Set<string>}
 */
export function specifiersOf(text, fromFile) {
  const out = new Set();
  for (const file of ts.preProcessFile(text, true, true).importedFiles) {
    for (const cand of specCandidates(file.fileName, fromFile)) {
      out.add(cand);
    }
  }
  const code = stripComments(text);
  for (const re of [MOCK_RE, EXPORT_NS_RE]) {
    for (const m of code.matchAll(re)) {
      /* `m.groups?.specifier` 在类型上仍是 `string | undefined`（TS 不认「正则里的必需分组在 matchAll 里
       * 必定存在」）—— 这处 `??` 是给 tsc 看的，不是给运行时看的，删了会撞脚本档类型检查（§13.5.14）。 */
      for (const cand of specCandidates(m.groups?.specifier ?? "", fromFile)) {
        out.add(cand);
      }
    }
  }
  /* 类型引用只认**注释里**那一份：`stripComments` 保持长度、把注释字符换成空格，
   * 所以「同一段在剥完注释的文本里变成空白」= 它落在注释里。代码里的动态
   * `import("…")` 扫描器已经报过，字符串里的同形文本则原样保留、不会命中这一条。 */
  for (const m of text.matchAll(TYPE_IMPORT_RE)) {
    const idx = m.index;
    if (code.slice(idx, idx + m[0].length).trim() !== "") {
      continue;
    }
    /* `m.groups?.specifier` 在类型上仍是 `string | undefined`（TS 不认「正则里的必需分组在 matchAll 里
     * 必定存在」）—— 这处 `??` 是给 tsc 看的，不是给运行时看的，删了会撞脚本档类型检查（§13.5.14）。
     * 同一行的字面量索引就是 `noUncheckedIndexedAccess` 那一层，规则没建模，按 §5.10 的 C 格留注释。 */
    for (const cand of specCandidates(m.groups?.["specifier"] ?? "", fromFile)) {
      out.add(cand);
    }
  }
  return out;
}

/**
 * 建反向 import 图：**候选路径 → 谁 import 了它**（含 barrel 转出口与别名）。
 *
 * 单独抽出来是为了让「按改动文件归因」能在**同一份图**上多跑几次 BFS ——
 * 逐文件各建一遍图会把约 220ms 的解析成本乘上改动文件数（与 §13.5.8.2「同一份
 * 输入被算了多少遍」是同一件事）。
 *
 * @param {Iterable<string>} nodes 参与建图的文件（源码 + 测试）
 * @param {(rel: string) => string | null} readTextOf
 * @returns {{importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}}
 */
export function buildImportedBy(nodes, readTextOf) {
  /** @type {Map<string, Set<string>>} */
  const importedBy = new Map();
  /** ④ 的比对面：注释里引用一个路径 ≠ 运行期读它，所以只留「代码文本」这一份。 */
  const codeTexts = new Map();
  /** ⑥ 用例 → 显式声明的源依赖（原始文本，可能以 `/` 结尾表示子树）。 */
  const declaredBy = new Map();
  for (const from of nodes) {
    const text = readTextOf(from);
    if (text === null) {
      continue;
    }
    if (isTestPath(from)) {
      codeTexts.set(from, stripComments(text));
      addDeclaredSources(declaredBy, from, text);
    }
    for (const cand of specifiersOf(text, from)) {
      let bucket = importedBy.get(cand);
      if (!bucket) {
        importedBy.set(cand, (bucket = new Set()));
      }
      bucket.add(from);
    }
  }
  return { importedBy, codeTexts, declaredBy };
}
