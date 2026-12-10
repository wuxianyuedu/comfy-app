## Fixed

- **`--gh-logs` 读 GA 日志附件时两种路径形状都试**（ISSUE #6434）：评论里的相对链是上传应答
  `assets.path` 的尾段（`<uid>/<uuid>/<文件名>`），而 `cnb pulls get-files` 认的是
  `<issues|pulls>/<数字 ID>/<key>/<文件名>` —— 按评论链手工复现的人喂前一种给后者必然 404，
  本次排障试错两次才猜到。
  - `ship-ga-logs-cnb.mjs` 新增 `assetPathCandidates()`：三段以上的路径多给一个「去掉首段」的
    候选，`fetchRelayAttachment()` 逐字那一段读不到时再试它；逐字那一段命中就**不**多发调用
    （顺序判据不动）。
  - 两种形状都读不回时，缺因里把两种形状**并列念出来**；附件链为空时明说「`/-/files/` 之后
    什么都没有」并跳过调用。
  - **判定一个字没动**：三态、退码、「取不到 ≠ 判红」全部照旧，本单只修可读性与成功率。

## Fixed（CI 红）

- **补过 oxfmt 格式闸**：`tests/ship-ga-logs-cnb.test.ts` 里那处
  `expect(assetPathCandidates(...)).toEqual([...])` 被 oxfmt 判成多行可合并（PR 的
  `typecheck-db-format` 与重档 `oxfmt 格式` 两格同时红在它上面）。本提交只跑
  `pnpm exec oxfmt <该文件>`，断言的语义一个字没动。
