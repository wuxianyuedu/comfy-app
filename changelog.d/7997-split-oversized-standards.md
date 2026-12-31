## Changed

`03` / `07` / `12` 三篇超预算规范按主题拆出分篇（母章各留开头几节 + 分篇导航），`11` 章的 `testing-vitest-patterns` 再拆出 `testing-harness-and-budgets`（§11.29–§11.31）；跨文档链接与 `SCOPED_DOCS` / 阅读范围表 / 仅评审台账同步迁移，规范正文按「不留 tracker 引用」口径清掉历史单号。

## Added

`pnpm doc:lines`（`scripts/docs/doc-lines.mjs`）：规范正文体量的只读读数 —— 逐篇行数 + 相对软预算（800–1000 行）的三态判定，`--json` / `--top` / `--all` / 点名篇章；软预算的适用面与读数入口写进 `docs/standards/README.md`。
