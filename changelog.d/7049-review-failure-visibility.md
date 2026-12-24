## Fixed

- **自主评审失败不再静默放行（#7049）**：视觉评审抛错或文本评审失败记入 `unreviewedShotIds`，并写 `logger.warn` 与 run 日志（含镜头 id 与原因）；规划器在有未评审镜头时停在人工审批停点（`awaiting_approval` / `shots`），不冒充通过也不直接定稿；抽卡达 `REVIEW_MAX_RETRY` 上限后自动走一次 `reprompt` 按评审意见改写提示词重出，仍不过再转人工；每次评审结果逐镜写入 run 日志。

- 同批修正 `README.md` / `AGENTS.md` 的 lint 规则计数到配置现场值 875（原写 820 与 `oxlint.parity.config.mjs` 不一致，`product-doc-number-parity` 用例对账失败）。
