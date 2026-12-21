## Fixed

- **按需/手动档 GA 跑不再把结论写进承重 commit-status（ISSUE 7220）**：按需档（`workflow_dispatch`，`--gh-logs` 触发的那一跑）判的是**点名提交自身的树**（分支头），而 PR 承重自动档（`repository_dispatch` 镜像跑）判的是**合并预览树**（`merge(PR head, master)`）——两个口径对同一张 PR 可以给出相反的红绿。此前按需档的 verdict 经 `inputs.merge_sha || inputs.head_sha` 兜底绑到源分支头 sha 的 commit-status，而 CNB「GA 回调结论回读」格的归属判据（`belongsToOtherRun` 第二层比本跑分支头）认不下它是别人 ⇒ **假绿可直接翻掉承重红、放行合并**（现场：PR 7205 当日自动档红/按需绿交替 5 轮，红 14:00 落地、假绿 14:21，只差时序没出事故）。修法 fail-closed：
  - `pr-gate.yml` 结论回调格的 `CNB_PULL_REQUEST_MERGE_SHA` 去掉 inputs 兜底：按需档恒「前提不成立」退 2、不写 status——按需档的本分是搬日志（3667 原意），不产承重结论。`inputs.merge_sha` 只保留给 relay 当日志身份（marker 的 `sha=`），不进判决面。
  - relay 评论的「判决」段在按需档（`GA_LOG_ON_DEMAND` 旗标）整段换成「**不承重**」话术：判绿不再念「允许合并」，明示「本跑判的是点名提交自身的树（非合并预览），结论不写 status、不拦合」；自动档逐字不变。
  - `ci-ga-verdict-callback.mjs` 读 `GA_ON_DEMAND` 旗标：按需档在前提收口前定案退 2，话术点名设计语义（不再是泛泛的「sha 缺席」）；显式 `--sha`（手跑复验）不受影响。
  - 守卫用例随语义分家改口径（`tests/ci-ga-trigger-map.test.ts`）：同名键 `CNB_PULL_REQUEST_MERGE_SHA` 在两个 step 上各一枚，relay 格继续守「末位兜 `inputs.head_sha`」（6189 原意），结论回调格改守「**不许**兜」（7220 fail-closed）——旧守卫「两处都要兜」会把本修法拦回去（PR 7222 首跑 test-gates 红在这一格）。
  - 已知取舍：自动档回调腿失败后「按需重跑补送结论」的救场路（6189 原意）随之关闭——那条路的结论同样判在点名树、不可信；CNB 侧回读到预算即「没判过」（fail-closed 红拦合），日志照旧可经 `--gh-logs` 取回。
