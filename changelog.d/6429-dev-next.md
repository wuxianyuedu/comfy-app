## Added

- **新增统一开发下一步的只读聚合入口 `pnpm dev:next`（#6429）**：一屏回答「接下来开发什么」，在运行时转调四个既有出处——`feature-catalog.md` §2（状态=灰度 / 部分实现 / 计划中）、`PRODUCTION-GAPS.md`（未勾的 `- [ ]` 项按 P0–P3 归组）、`team-architecture-roadmap.md` §3（路线阶段）、CNB open issues（按优先级排）——把候选摆到一起，**不复制清单、不判先做哪条**（取舍归人）。它是读数不是判据：恒退 0（仅未知旗标退 2）、不进 pre-commit / check:all，登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`；某源读不到点名「没读到」并带原因，绝不折成「0 条」（口径同 `pnpm doctor:env`）。配 `docs/guides/dev-next.md` 与 `tests/dev-next.test.ts`。
