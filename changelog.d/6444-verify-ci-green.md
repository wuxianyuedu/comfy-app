## Changed

- **CI 验证载体**：全规则档挂账已归零（`fullRulesetStock=[]`），本次仅用于在 CI 上复核
  `pnpm lint` + 全量 gate + `check-oxlint-zero-rules` 三项在主干上全绿，不含代码改动。
