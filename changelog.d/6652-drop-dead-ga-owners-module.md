## Fixed

- **删掉 GA 回读族的死模块 `scripts/ci/ci-ga-verdict-owners.mjs`（#6652，270 行）**：
  它的唯一导出 `readCallbackOwners` **一处 importer 都没有**（`git grep` 只剩历史碎片、注释文字、
  账本登记、lint 存量条目），线上真正在跑的是 `ci-ga-verdict-status.mjs:615` 那份同名实现，
  `ci-ga-verdict-readout.mjs` 也是从 `./ci-ga-verdict-status.mjs` 取它。
  两份逐字对比**不是注释差，是判决行为差**——`status.mjs` 那份多出 #6606 的 PR 档短路
  （`env` / `prTokenLacksHistoryScope` / 本跑一次列表查询都不发）、#6372 的 `asked.add(sn)`，
  以及 `finish()` 收口（保证每条 return 路径都落 `deniedOut` 标记）；`owners.mjs` 停在 #6606 之前。
  ⇒ 它是拆分时留下的旧版残留，**权威那一份是 `status.mjs`**。走单上的「删」这条路：
  无 importer 的模块删掉不改任何判据与退码（这也是没踩到「别顺手合并两份漂开的实现」那条红线的原因
  —— 合并才是改判决，删死件不是）。
  同批改掉三处指向它的过期描述，避免留下新的错话：
  - `.gate-executor-ledger.json`：删 `ci-ga-verdict-owners.mjs` 那一格；`ci-ga-verdict-probe.mjs` 的
    「由谁调用」从「由 `ci-ga-verdict-owners.mjs` 调用」改成实际那一份（`ci-ga-verdict-status.mjs`
    import 并在 `:41` 转出，`tests/ci-ga-verdict-readout.test.ts` 亦直接 import `callbackSnOf`）。
  - `scripts/lib/oxlint-full-ruleset-stock/no-unnecessary-condition-p1.mjs`：删掉指向已删文件的存量条目。
  - `ci-ga-verdict-hints.mjs` 与 `tests/ci-ga-verdict-readout.test.ts` 里「环 3 住在 `owners.mjs`」两处
    注释，改为指向 `status.mjs` 的 `readCallbackOwners`。
