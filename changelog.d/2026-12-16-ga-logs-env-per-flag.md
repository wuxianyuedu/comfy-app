## Fixed

按需档触发命令的 env 形状：每一枚各带自己的 `--env`。

- 旧形状是一枚 `--env` 后面跟一串裸位置参数，而 `cnb build start-build` 的 `--env` 是
  「可多次传入」的单值旗标 ⇒ 平台只认到第一枚（`GA_LOG_PR_NUMBER`），
  `GA_LOG_MERGE_SHA` / `GA_LOG_PR_LABEL` / `GA_LOG_PR_TITLE` / `GA_LOG_HEAD_SHA` 全被丢掉。
- 后果一串：按需档 relay 的 marker `sha=` 退回 `head_sha`（master HEAD）⇒ 本地按 sha 认领
  **永不命中**，`--gh-logs pr:` 每次等满墙钟预算（15 分钟）只念「没有结论」；结论送回的前提
  缺一半 ⇒ 按需档的 `commit-statuses` 一条都写不出去，CNB 侧回读格只能折「没判过」
  （fail-closed 红）；run 标题只剩 sha。
- 既有用例只断言「值在 argv 里」，裸值形状照样全绿 —— 补一条形状回归：
  每枚 env 值必须紧跟自己的 `--env`。
