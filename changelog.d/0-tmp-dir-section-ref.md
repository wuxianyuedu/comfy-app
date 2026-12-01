## Changed

- **`.tmp/` 作业目录的章节号引用归位到 §12.8.8**：`scripts/lib/git-dir.mjs`、
  `scripts/gates/precommit-timing.mjs`、`scripts/gates/premerge-timing.mjs` 三处注释与
  `tests/git-dir.test.ts`、`tests/precommit-timing.test.ts` 两处用例标题/注释写的是
  §12.8.7，而那一节真实是「加载界面的覆盖范围」；本机作业目录是 §12.8.8。
  同批把 §12.8.8 的子目录表补到与磁盘一致：`ship/` / `ship-notes/` / `screenshots/` /
  `diagnostics/` / `probes/` 五类生产者原先没登记。纯注释与规范文档修订，无行为变化。
