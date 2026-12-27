## Fixed

- 每日 / 桌包红评论的「失败原因（日志原话）」补通用退出码兜底：当只有 `##[error]Process completed with exit code N.`、没有 `[红]` / `Error:` 行时，取退出码注解之前最近一条带失败语义的脚本诊断行（如 `[version:set] package.json 里找不到版本号字段 ⇒ 三处不写。`）作为失败原因，并纳入关键行；Playwright 解析拆到 `scripts/ci/ci-ga-failure-playwright.mjs` 以守住文件行数口径。
