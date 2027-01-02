## Fixed

- **审批变更单不校验 before 基线会静默覆盖新改动**：批准前对 patch 覆盖到的字段比较
  `request.before` 与当前内容，不一致时返回 `CONFLICT`（含冲突字段与当前值摘要）并保留
  `pending`，不再静默覆盖提案后的新改动。
- 用例：`change-request.test.ts` 覆盖提案后同字段被改再批准被拒且内容不被覆盖。
