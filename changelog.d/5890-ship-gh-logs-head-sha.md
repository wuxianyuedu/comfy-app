## Fixed

- `pnpm ship --gh-logs pr:<号>` 按 PR 当前 HEAD sha 归属 CNB relay 日志；命中旧 sha relay 时不再回读旧日志，明确报“当前 HEAD 尚无可用 GA 日志附件”（#5890）
