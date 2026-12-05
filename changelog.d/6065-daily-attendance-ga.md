## Fixed

- 每日档迁 GA 后，`pnpm check:daily-attendance` 不再只认 CNB 构建列表 + `crontab:`：新增 GA 取数面（`scripts/ci/ci-ga-daily-attendance.mjs`），认 `.github/workflows/daily.yml` 的 `schedule` / `workflow_dispatch` run、`conclusion` 整跑绿/红与三态退码；CNB 侧每日派发与 `DAILY_LANE_PIPELINES` / `DAILY_ATTENDANCE_LANES` 作为历史窗口保留，`classifyBuildOutcome()` 逐格判定不重写。
- `no-platform-ci-config` 在册判据与 GA `daily.yml` 对账保持；本机 `.cnb.yml` 无 `crontab` 定时流水线，每日格 ⇄ GA step 以 `DAILY_GATE_EXECUTORS` 为准；修掉 `.cnb.yml` 中已失效的 `crontab` 与 `check:daily-attendance` 说明。
- 测试：`tests/check-daily-attendance.test.ts` 覆盖 GA scheduled daily、`workflow_dispatch`、单跑不算每日、真失败/取消/在跑/超窗、离线 `fetchImpl`、`main` GA 优先；`tests/no-platform-ci-config.test.ts` 继续核在册。
