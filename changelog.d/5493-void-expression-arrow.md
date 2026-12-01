## Fixed

- **`check-passive-view-io.cjs` 的箭头简写不再把 `void` 当返回值交出去**（ISSUE #5493）。
  `scanTree()` 的递归访问器写成 `(child) => visit(child, node)`，而 `visit` 返回 `void` ——
  这正是已清零的 `typescript(no-confusing-void-expression)` 判的那一形，主干上
  `check-oxlint-zero-rules` 因此退 1（41 条清单命中 1 处）。改成块体调用，与那条规则
  清零批的既有形态一致；不抬基线、不加禁用、不动 `ZERO_RULES`。
  读数：`node scripts/gates/check-oxlint-zero-rules.mjs` 退 0（3347 份文件 0 命中），
  `pnpm run lint:oxlint` 0 warnings / 0 errors，判据本体与自测全绿。

- **补上 `tests/doc-check-hook-wiring.test.ts` 的 `FORM_PREPASS` 镜像行**（PR #5495 的 CI 现场）。
  `#5472` 往 `.githooks/pre-commit` 的 D0 块加了「视图层自己取数的硬闸」，同批登记了
  `scripts/base-check/declared-hook-steps.mjs`，却漏了这份测试自己维护的 D0 顺序名单 ——
  「D0 的成员与顺序都不许无声变化」当场红（`expected [ 'CHANGELOG 碎片', …(22) ] to deeply
  equal [ 'CHANGELOG 碎片', …(21) ]`）。补一行登记，位置与钩子块里的插入点一致。
