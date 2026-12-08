## Fixed

- **PR 档类型检查补 `next typegen`（#6327）**：GA `pr-gate.yml` 的「类型检查」step 直接跑 `tsc --noEmit`、绕过了 `package.json` 的 `typecheck` 脚本，`typedRoutes` 的 `.next/types/link.d.ts` 在 CI 从未生成（开关静默失效）。step 前补同一条前置（仍经 `ci-run-tool.mjs`，并在 `GA_PR_INFRA_STEPS` 登记为「只生成、不判红」的基础设施步）；`tests/next-typed-routes.test.ts` 增加契约：`next typegen` 必须出现在 `tsc --noEmit` 之前。
