import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

/**
 * @typedef {{ file: string, title: string | null, component: string | null,
 *   args: string[], group: string | null, matchesDir: boolean }} StorySurfaceEntry
 * @typedef {{ stories: StorySurfaceEntry[], missingTitle: string[],
 *   missingComponent: string[],
 *   groupDeviations: { file: string, group: string, expected: string }[] }} StorySurfaceReport
 */

/**
 * 类型引用点是否落在**函数返回类型**那一侧。
 *
 * 判法是「沿包装节点往上找宿主，宿主是函数且引用点长在它的 `.type` 上」：
 * `function f(): XProps`、`const f = (): XProps => …` 都命中；而
 * `(a: XProps)` 与 `const x: XProps = {…}` 的宿主分别是 `Parameter` /
 * `VariableDeclaration`，不命中。
 * @param {ts.Node} node `XProps` 那个标识符
 * @returns {boolean}
 */
export function isReturnTypePosition(node) {
  /** @type {ts.Node} */
  let current = node;
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  while (current.parent !== undefined) {
    const parent = current.parent;
    if (
      ts.isFunctionDeclaration(parent) ||
      ts.isFunctionExpression(parent) ||
      ts.isArrowFunction(parent) ||
      ts.isMethodDeclaration(parent)
    ) {
      /* 引用点长在函数的返回类型注解上 → 出参；长在参数上是入参。 */
      return parent.type === current;
    }
    /* 交叉 / 联合 / 括号 / 类型运算符 / 类型引用：继续往上，它们不改变方向。 */
    if (
      ts.isIntersectionTypeNode(parent) ||
      ts.isUnionTypeNode(parent) ||
      ts.isParenthesizedTypeNode(parent) ||
      ts.isTypeOperatorNode(parent) ||
      ts.isTypeReferenceNode(parent)
    ) {
      current = parent;
      continue;
    }
    return false;
  }
  return false;
}

/** 读同目录里其余 `.ts` 兄弟模块（可能放着 props 接口）。
 *  @param {string} componentFile
 *  @returns {ts.SourceFile[]} */
export function siblingTypeSources(componentFile) {
  const dir = path.dirname(componentFile);
  /** @type {ts.SourceFile[]} */
  const out = [];
  for (const entry of fs.readdirSync(dir)) {
    if (!entry.endsWith(".ts")) {
      continue;
    }
    if (entry.endsWith(".d.ts") || entry.endsWith(".test.ts")) {
      continue;
    }
    const full = path.join(dir, entry);
    out.push(
      ts.createSourceFile(
        full,
        fs.readFileSync(full, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
      ),
    );
  }
  return out;
}

/** 类型里含 `undefined`（`string | undefined` / `undefined`）即视为可缺省。
 *  @param {ts.TypeNode} type @returns {boolean} */
export function typeAllowsUndefined(type) {
  let allows = false;
  /** @param {ts.Node} node */
  const check = (node) => {
    if (node.kind === ts.SyntaxKind.UndefinedKeyword) {
      allows = true;
    }
  };
  /** @param {ts.Node} node */
  const visit = (node) => {
    check(node);
    ts.forEachChild(node, visit);
  };
  /* 只往里走一层联合就够了：`X | undefined`，以及 `Partial<…>` 已在外面被排除。 */
  if (ts.isUnionTypeNode(type)) {
    for (const t of type.types) {
      check(t);
    }
    return allows;
  }
  visit(type);
  return allows;
}

/**
 * 把 import 说明符解析成绝对路径（只为比对「是不是同一个文件」）。
 *
 * 只认两种写法：同目录 / 上级的相对路径（`./x`、`../x`）与仓库别名
 * （`~/components/ui/x`）—— 与 `coverage-ledger.mjs` 的 `componentTargetsOf`
 * 同一口径（那一条按同样两种写法算「谁是这个组件的 story」）。
 * @param {string} spec
 * @param {string} fromDir
 * @param {string} repoRoot
 * @returns {string | null}
 */
export function resolveSpecifier(spec, fromDir, repoRoot) {
  const base = spec.startsWith("~/")
    ? path.join(repoRoot, "src", spec.slice(2))
    : spec.startsWith(".")
      ? path.resolve(fromDir, spec)
      : null;
  if (base === null) {
    return null;
  }
  const withSlash = base.replaceAll("\\", "/");
  /* 说明符通常不带扩展名，比对的是**文件**：按 `.tsx` / `.ts` 试出真实存在的那份。 */
  for (const ext of ["", ".tsx", ".ts"]) {
    if (fs.existsSync(withSlash + ext)) {
      return fs.realpathSync(withSlash + ext);
    }
  }
  return withSlash;
}

/**
 * 读故事文件源码（`missingRequiredArgs` 要按**文件**判「有没有赋值点」，
 * 而调用方只传路径 —— 只在必要时读一次）。
 * @param {string} storyFile
 * @returns {ts.SourceFile | null}
 */
export function storySourceOf(storyFile) {
  if (!fs.existsSync(storyFile)) {
    return null;
  }
  return ts.createSourceFile(
    storyFile,
    fs.readFileSync(storyFile, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
}

/**
 * 从 `ComponentProps<typeof C>`（可再叠 `["轴"]`）里取**必填**的属性名。
 *
 * 刻意只认这一种形态：包裹过的（`PropsWithChildren<…>` / 交叉类型 / `Omit<…>`）
 * 一律给 `null` 表示「读不到」—— 判据宁可漏，也不能误报（误报一次，成员就会把
 * 它删掉，那比没有判据更糟）。要读穿这些包裹得有类型程序，那是另一层的事。
 * @param {ts.TypeNode} type
 * @returns {string[] | null} 读不到时给 null
 */
export function componentPropKeys(type) {
  if (!ts.isTypeReferenceNode(type)) {
    return null;
  }
  const name = type.typeName.getText();
  if (name === "Partial") {
    return [];
  } // 全可选，没有必填项
  /* `ComponentProps<typeof C>` 的成员住在组件的类型上 —— 静态读不到，交给调用处
     按「不判」处理（见文件头的已知边界）。 */
  return null;
}

/** 故事同目录的组件源码（`badge.stories.tsx` → `badge.tsx`，再试 `.ts`）。
 *  @param {string} storyFile @returns {string | null} */
export function componentSourceOf(storyFile) {
  const base = storyFile.replace(/\.stories\.tsx$/, "");
  for (const ext of [".tsx", ".ts"]) {
    if (fs.existsSync(base + ext)) {
      return base + ext;
    }
  }
  return null;
}
