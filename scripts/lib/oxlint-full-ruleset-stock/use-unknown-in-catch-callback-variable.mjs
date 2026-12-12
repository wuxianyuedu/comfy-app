/**
 * 「全规则档」存量挂账 · `typescript/use-unknown-in-catch-callback-variable`（ISSUE #6455）。
 *
 * B 批第一块把 36 处里的 35 处收窄成 `unknown`（TS 写 `(error: unknown)`，`.mjs` / `.cjs`
 * 用 JSDoc `@param {unknown}`）。**余下 1 处**在 `scripts/dev-launcher.mjs`：那份脚本已顶在
 * `scripts/**` 900 行硬闸上（899/900），JSDoc 注释会把 `.catch` 的参数挤成多行、必然越线 ——
 * 与「拆 launcher」同一件事，留给拆文件那一批。名单是逐字路径，新增文件不继承豁免。
 *
 * @type {Record<string, number>}
 */
export const stock = {
  "scripts/dev-launcher.mjs": 1,
};
