## Fixed

- **`check-passive-view-io.cjs` 的箭头简写不再把 `void` 当返回值交出去**（ISSUE #5493）。
  `scanTree()` 的递归访问器写成 `(child) => visit(child, node)`，而 `visit` 返回 `void` ——
  这正是已清零的 `typescript(no-confusing-void-expression)` 判的那一形，主干上
  `check-oxlint-zero-rules` 因此退 1（41 条清单命中 1 处）。改成块体调用，与那条规则
  清零批的既有形态一致；不抬基线、不加禁用、不动 `ZERO_RULES`。
  读数：`node scripts/gates/check-oxlint-zero-rules.mjs` 退 0（3347 份文件 0 命中），
  `pnpm run lint:oxlint` 0 warnings / 0 errors，判据本体与自测全绿。
