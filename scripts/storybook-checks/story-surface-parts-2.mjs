import ts from "typescript";

/**
 * @typedef {{ file: string, title: string | null, component: string | null,
 *   args: string[], group: string | null, matchesDir: boolean }} StorySurfaceEntry
 * @typedef {{ stories: StorySurfaceEntry[], missingTitle: string[],
 *   missingComponent: string[],
 *   groupDeviations: { file: string, group: string, expected: string }[] }} StorySurfaceReport
 */

/**
 * 遍历一棵 AST。
 * @param {ts.Node} root @param {(node: ts.Node) => void} fn @returns {void}
 */
export function walk(root, fn) {
  fn(root);
  ts.forEachChild(root, (child) => {
    walk(child, fn);
  });
}

/** 节点带 `export` 修饰符。
 *  @param {ts.Node} node @returns {boolean} */
export function hasExportModifier(node) {
  /* `modifiers` 只长在 `HasModifiers` 那几个节点上，先判一下再读。 */
  if (!ts.canHaveModifiers(node)) {
    return false;
  }
  return ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) === true;
}
