/**
 * doc-facts-layout.cjs — `artifact.layout` 事实的提取（`doc:check` 的「产物路径布局」判据用它）
 *
 * 为什么单独一份文件：`doc-facts.cjs` 的 `max-lines` 硬闸是 400 行（skipBlankLines /
 * skipComments 口径），这个提取函数把它顶过线了 —— 与 `doc-facts-parts.cjs` 拆出来
 * 同一条理由（拆件而不是给判据自己开豁免）。
 *
 * 口径与 `doc-facts.cjs` 其余提取函数一致：**真实值只在源码**，这里只读不写；
 * 读不到必须抛（静默返回空集会让判据对着空集比对 = 恒绿）。
 */
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
/** @param {string} p */
const readText = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/* ── 产物目录布局（`generated/<媒体类型>/<模型名>/<模式码>/<taskId>/` + 固定子层）──
 * 为什么要有这一条：文档里的产物路径是**读者照着去找文件**的东西，布局改过之后
 * 没有判据回头核，于是 `generated/projects/<projectId>/<taskId>` 这种旧写法留在
 * 文档里一年多（projectId 早已不进路径）。这不是启发式：它判的是一个**字面量**
 * （`generated/` 之后第一段）对一份**登记值**（布局的第一段是什么）。
 *
 * 权威源是 `src/lib/media/output-layout.ts`（形状）与 `src/lib/media/output-paths.ts`
 * （固定子层根函数的 `path.join(root, "<name>")`）。**不另列名单**：子层是从代码里
 * 现扫的，布局首段从 `taskOutputSegments()` 的返回体里现读的第一项表达式名。
 * 解析落空必须抛（否则判据对着空集比对 = 恒绿）。
 */
function extractArtifactLayout() {
  const layout = readText("src/lib/media/output-layout.ts");
  const root = layout.match(/export\s+const\s+ARTIFACT_ROOT_DIR\s*=\s*"(?<dir>[^"]+)"/);
  if (!root?.groups?.["dir"]) {
    throw new Error("无法从 src/lib/media/output-layout.ts 提取 ARTIFACT_ROOT_DIR");
  }
  const segs = layout.match(/function\s+taskOutputSegments[^{]*\{(?<body>[\s\S]*?)\n\}/);
  const returned = segs?.groups?.["body"]?.match(/return\s+\[\s*(?<first>[^,\]]+)/);
  if (!returned?.groups?.["first"]) {
    throw new Error(
      "无法从 src/lib/media/output-layout.ts 的 taskOutputSegments 提取目录首段（布局形态变了？）",
    );
  }
  /* 固定子层：`output-paths.ts` 里每个 `path.join(root, "<name>" | CONST)` 就是一层。
   * 常量名回 `output-layout.ts` 的 `export const NAME = "value"` 解析（如 CAS 对象库的
   * `CAS_OBJECTS_SUBDIR`），避免布局常量与文档判据各维护一份字面量。 */
  const paths = readText("src/lib/media/output-paths.ts");
  const layoutConsts = new Map(
    [
      ...layout.matchAll(/export\s+const\s+(?<name>[A-Z][A-Z0-9_]*)\s*=\s*"(?<value>[a-z0-9-]+)"/g),
    ].map((m) => [m.groups?.["name"] ?? "", m.groups?.["value"] ?? ""]),
  );
  const sublayers = [
    ...new Set(
      [...paths.matchAll(/path\.join\(root,\s*(?<token>"[a-z][a-z0-9-]*"|[A-Z][A-Z0-9_]*)/g)].map(
        (m) => {
          const token = m.groups?.["token"] ?? "";
          return token.startsWith('"') ? token.slice(1, -1) : (layoutConsts.get(token) ?? "");
        },
      ),
    ),
  ].filter((n) => n !== "");
  /* 任务产物布局之外的**旧布局**（`projects/`）：它只作为「历史上出现过、现在不许
   * 再写进文档」的对照值，从 `PROJECTS_SUBDIR` 现读 —— 不是判据自己的名单。 */
  const legacy = layout.match(/export\s+const\s+PROJECTS_SUBDIR\s*=\s*"(?<name>[^"]+)"/);
  if (!sublayers.length) {
    throw new Error("无法从 src/lib/media/output-paths.ts 提取固定子层（形态变了？）");
  }
  return {
    legacySubdirs: legacy?.groups?.["name"] ? [legacy.groups["name"]] : [],
    root: root.groups["dir"],
    sublayers,
    taskFirstSegment: returned.groups["first"].trim(),
  };
}

module.exports = { extractArtifactLayout };
