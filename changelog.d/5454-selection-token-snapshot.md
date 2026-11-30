## Fixed

- 选中态新增的 `--color-selection-edge` / `--color-selection-tone` 两个 token 补进
  `tests/__snapshots__/theme-tokens.css-theme-surface.txt`（#5454）：`@theme` 声明的
  文件快照此前没跟着改，PR 门禁的「固定结构用例」档红在
  `theme-tokens-compile-source.test.ts` 的快照比对。
