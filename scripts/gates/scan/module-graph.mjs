#!/usr/bin/env node
/**
 * module-graph.mjs —— 门禁共用的**模块图读取器**（`src/**` 的 import 说明符 → 磁盘文件）。
 *
 * 为什么要有这一份：同一件事（「这个文件的 import 指向谁、那个文件在不在」）
 * 此前被抄在两个判据里 —— `lib-node-only-scan.mjs`（去注释 + 解析 + 候选落盘）、
 * `check-circular-deps.cjs`（tarjan + 同一套候选）；已退役的 `devtools/repair-imports.cjs`
 * 是第三份（同一套候选，只多一步写盘）。候选清单必须与 tsconfig 的解析口径一致，
 * 抄三份 = 三处漂移，而漂移的形态是静默的（某一处漏了 `/index.ts`，判据就永远看不见
 * 那一类断链）。ISSUE #5441 就是把它收成一份的那一轮。
 *
 * 识别面：静态 import、裸副作用 import、`export … from`（值 vs type）、字面量
 * 动态 `import()` 与 `require()`；模板串含 `${}` 的说明符标 `unresolved` 交调用方
 * 「需人工确认」。不识别：运行时拼接出的说明符（无法静态解析，按 unresolved 处理）。
 * 刻意**只做读**：解析说明符、判断落盘文件、去注释、抽 import。判据各自的
 * 「往哪走、走到谁停下」是它们自己的事（硬规则 24 的边界：共享内核里不放任何
 * 一侧的判据代码）。
 */
import fs from "node:fs";
import path from "node:path";

/**
 * 说明符解析时补的后缀（与仓库真实解析口径一致）。
 *
 * 顺序即优先级：`x` → `x.ts` → `x.tsx` → `x.js` → `x.jsx` → `x/index.ts` →
 * `x/index.tsx` → `x/index.js`。缺了任何一项，那一类 import 在依赖图上就是
 * 「不存在」，而判据一声不吭。
 *
 * `.js` / `.jsx` 这一组不是顺手加的：本仓的别名说明符真的会指到 `.js`
 * （`~/env` → `src/env.js` 五处），少了它就等于把这五处判成断链 —— 而它们
 * 一直是好的。**tsc 侧的口径比这里宽**（`allowJs` + esModuleInterop 让它认
 * 更多形态），所以这张表只承诺「这几种一定解析得出」，不承诺穷尽。
 */
export const MODULE_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  "/index.ts",
  "/index.tsx",
  "/index.js",
];

/**
 * 去注释（口径与 `tests/helpers/strip-comments.ts` 同形）。
 *
 * 判据看的是**真 import**，不是注释里的示例 —— 本仓的注释里写着大量
 * `import fs from "node:fs"` 与「别这么写」的反例，不去注释会让它们全进图。
 *
 * @param {string} src
 * @returns {string}
 */
export function stripComments(src) {
  return src.replaceAll(/^\s*\/\/.*$/gm, "").replaceAll(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * 抽出模块的 import 列表（值导入与 type-only 分开标注）。
 *
 * 覆盖三种形态：`import x from "s"` / `import { a } from "s"`（统一成 clause）、
 * 裸副作用 `import "s"`（clause 为空串）。`import type` 的 clause 以 `type ` 开头，
 * 调用方据此跳过 —— 类型导入不进运行时图。
 *
 * @param {string} src 已去注释的源码
 * @returns {Array<{ clause: string, spec: string, unresolved?: boolean }>}
 */
export function parseImports(src) {
  /** @type {Array<{ clause: string, spec: string, unresolved?: boolean }>} */
  const out = [];
  const fromRe = /import\s+(?<clause>[\s\S]*?)\s+from\s+["'](?<spec>[^"']+)["']/g;
  let m;
  while ((m = fromRe.exec(src))) {
    const clause = m.groups?.["clause"] ?? "";
    const spec = m.groups?.["spec"] ?? "";
    out.push({ clause: clause.replaceAll(/\s+/g, " ").trim(), spec });
  }
  const bareRe = /(?:^|\n)\s*import\s+["'](?<spec>[^"']+)["']/g;
  while ((m = bareRe.exec(src))) {
    const spec = m.groups?.["spec"] ?? "";
    out.push({ clause: "", spec });
  }
  /* 再导出（`export … from`）：值边与类型边分开；`export type … from` 的 clause
   * 以 `type ` 开头，下游与 `import type` 同一条过滤。 */
  const exportRe = /(?:^|\n)\s*export\s+(?<clause>[^;]*?)\s+from\s+["'](?<spec>[^"']+)["']/g;
  while ((m = exportRe.exec(src))) {
    const raw = (m.groups?.["clause"] ?? "").replaceAll(/\s+/g, " ").trim();
    if (raw === "") {
      continue;
    }
    const spec = m.groups?.["spec"] ?? "";
    out.push({ clause: raw.startsWith("type ") ? raw : `export ${raw}`, spec });
  }
  /* 动态 `import("…")` / `require("…")`：字面量可解析；模板串含 `${}` 时说明符算不出，
   * 标 `unresolved` 交给调用方按「需人工确认」处理，不冒充已判过。 */
  const callRe =
    /(?:^|[^\w$.])(?:import|require)\s*\(\s*(?<quote>["'`])(?<spec>[\s\S]*?)\k<quote>\s*\)/g;
  while ((m = callRe.exec(src))) {
    const quote = m.groups?.["quote"] ?? "";
    const spec = m.groups?.["spec"] ?? "";
    const unresolved = quote === "`" && spec.includes("${");
    out.push({ clause: "dynamic", spec, ...(unresolved ? { unresolved: true } : {}) });
  }
  return out;
}

/**
 * 把一个说明符解到磁盘上的模块；解不出（外部包 / 不存在）回 `null`。
 *
 * 三类说明符在这里**分开回答**，因为「解不出」的原因不同，而调用方的下一动作
 * 完全不同：
 *   · 相对说明符（`.` 开头）—— 必须解得出，解不出就是断链；
 *   · 别名说明符（`~/` / `@/`）—— 同上，`@/` 落 `src/`、`~/` 落 `src/`；
 *   · 外部包与 node 内建 —— 本来就不该解到仓库文件，`null` 是正常答案。
 *
 * @param {string} fromFile 发起导入的文件的绝对路径
 * @param {string} spec 说明符原文
 * @param {string} srcRoot `src/` 的绝对路径（别名说明符的根）
 * @returns {string | null}
 */
export function resolveLocal(fromFile, spec, srcRoot) {
  /** 本地（相对 / 别名）说明符的基准路径；外部包给 `null`。 */
  let base;
  if (spec.startsWith("~/") || spec.startsWith("@/")) {
    base = path.join(srcRoot, spec.slice(2));
  } else if (spec.startsWith(".")) {
    base = path.resolve(path.dirname(fromFile), spec);
  } else {
    return null;
  }
  return (
    MODULE_SUFFIXES.map((suffix) => base + suffix).find(
      (c) => fs.existsSync(c) && fs.statSync(c).isFile(),
    ) ?? null
  );
}

/**
 * 递归列出 `dir` 下的 `.ts` / `.tsx`（跳过用例与声明文件）。
 *
 * @param {string} dir
 * @param {string[]} [out]
 * @returns {string[]}
 */
export function listModules(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      listModules(full, out);
      continue;
    }
    if (
      !/\.(?:ts|tsx)$/.test(name) ||
      /\.(?:test|spec)\.tsx?$/.test(name) ||
      name.endsWith(".d.ts")
    ) {
      continue;
    }
    out.push(full);
  }
  return out;
}
