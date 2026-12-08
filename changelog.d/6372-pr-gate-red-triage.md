## Fixed

- PR #6372 的 `质量门禁` 三格红里有**两格是本 PR 自己的判据面**（`GA 判红日志` run 48108154661
  · sha `4b901d1e`，日志尾部逐字读数）：
  - **类型检查**：`tests/ci-ga-verdict-readout.test.ts(898/899,48): error TS2353:
    Object literal may only specify known properties, and 'others' does not exist in type
    '{ present: boolean; state: string; }'` —— 新增的「第四档读数」用例直接把 `{ present, others }`
    喂给 `verdictFromStatus()`，而那份 JSDoc 的入参形状还停在拆层前的 `{ present, state }`。
    类型面因此拒绝它，而 `.mjs` 走 `allowJs` + `checkJs` 进主 tsconfig 是零容忍硬闸（§13.5.14.1）。
  - **重档静态判据 / 固定结构用例**：`check-gate-executors.cjs` 报 2 处不一致 ——
    `scripts/ci/ci-ga-verdict-judge.mjs` 与 `scripts/ci/ci-ga-verdict-status.mjs` 既不在判据表里、
    也没在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates` 里登记「它是什么 + 为什么不是判据」
    （ISSUE #5441）。同族六个 `ci-ga-verdict-*.mjs` 都有这一条，新拆/新抽的两个漏了。
- 修法：
  - `verdictFromStatus()` 的入参形状描回 `readCallbackStatus()` 的原样返回值（带上 `others`）——
    第四档「看见了别人的」本来就要读它；用例那一侧同批把入参补成原形（`state: ""`，
    因为本跑一份没有时它确实是空串，不是第四种终态）。
  - 两条脚本按同族六件的原样登记进 `.gate-executor-ledger.json` 的 `notGates`：
    它们是**模块件**（被入口 import / 按名字调起，没有自己的判决），所以不占判据表那一格。
- 本地读数：`tsc --noEmit` 通过；`lint:oxlint` 0 warning / 0 error（3737 文件）；
  `check-gate-executors.cjs` 109 份判据脚本全过；受影响 9 份用例 230 条全绿。
- 同处再补一格：上面那条「只在终态时收工」的判据把 `success` 也算成了「认不出 ⇒ 降 2」。
  GA 自己把绿送到了，归属只说明「查不到这条 status 属于哪一跑」，不说明这条绿不成立 ——
  拿一枚读不到的读权去拦一个已经送到的结论，是把 fail-closed 用在了「结论来了但信使的
  工牌没带」上。现在 `unverifiedStatus()` 只在**已跑完且折出来不是绿**（`failure` / `error`）
  时成立；红仍降 2（别人的红折成本跑的红 = 拿别人的失败拦合，理由未变）。
