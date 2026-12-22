## Fixed

- `module-graph.mjs` 识别面补齐：`export … from`（值 vs type）、字面量动态 `import()` / `require()`、模板串说明符（含 `${}` 标 `unresolved`，下游退 2「需人工确认」）；`lib-node-only-scan` 与 `check-unreachable-imports` 接此面。
- `spawn-shell-scan.mjs` 扫描面补 `src/**`；`kill-process-tree.test.ts` 的两处 `execSync("ps …")` 改 `execFileSync("ps", [...])`（不起 shell）。
- `check-dead-exports.cjs` 从全仓词元计数改为按 import 说明符图的消费判定（再导出链传递、相对说明符按所在文件解析），无关文件里的字符串 / 属性名 / 同名导出不再算消费；导出清单跳过转发型 `export { … } from`。
- 新增 `module-graph`、`spawn-shell-scan-src/span` 与死导出图判据、断链 import 动态面负控用例。
