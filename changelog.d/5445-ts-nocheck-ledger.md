## Fixed

- `@ts-nocheck` 此前是本仓唯一一条「新增即豁免」的通道：写一行，整份脚本从类型判决面上消失，
  不红、不计数、不需要理由（立案时实测 103 份，其中 6 份光秃 —— 含 `pnpm doc:check` /
  `pnpm doc:render` 的执行者自己）。新增判据 `scripts/gates/check-ts-nocheck-ledger.cjs` 与台账
  `scripts/gates/.ts-nocheck-baseline.json` 做**双向对账**：清单外新增 ⇒ 红、台账里有而源码里
  没有了 ⇒ 红、任一条目没有可读理由（12 字下限 + 占位说法不算）⇒ 红。进 `.githooks/pre-commit`
  的 D0（纯读文件，< 0.3s）、`pnpm check:all` 的 `tsNocheckLedger` 与 GA `pr-gate.yml` 静态格。
  那 6 份光秃的补上了可读理由；台账**不记份数**（份数由判据每次现算，记进去就是第二份会漂的
  副本），只记每份属于哪一类与它凭什么还进不了类型面。

- 同一轮修掉一处**让整份 `pr-gate.yml` 解析失败**的写法（PR #5537 的 CI 现场）：
  新加那一格的 step 名以反引号开头（``- name: `@ts-nocheck` 台账``），而**以反引号开头的
  裸标量是 YAML 的保留字符** ⇒ 整份 workflow 不可解析（`Plain value cannot start with
  reserved character \``），GA 侧因此一行都跑不起来，`受影响用例`/`固定结构用例` 两格的
  失败是它的下游而不是自身读数。改成带引号的字符串形态（`` - name: '`@ts-nocheck`台账' ``），
  名字逐字不变（门格总账 /`GA_STEP_RE` 仍认同一格）。

- 两侧门禁清单同批补上这一档：`pnpm check:all` 的 `tsNocheckLedger`（`quality-gate.mjs`）与
  Windows 双击入口的 `-Mode tsNocheckLedger`（`quality-gate.ps1` 的 `$Blocks` + `ValidateSet`）
  是**同一份判定的两个入口**，只写一侧时 `tests/ps1-consistency.test.ts` 的「两侧门禁名集合
  一致」会红（PR #5537 的 CI 现场）。

- 台账随主干漂移同步一次（合并 `#5441` 之后）：退役的 `scripts/devtools/repair-imports.cjs`
  从台账摘掉、接替它的 `scripts/gates/check-unreachable-imports.cjs` 登记进来。这一笔就是这条
  判据自己抓出来的两向读数（清单外新增 + 陈旧豁免文案逐字来自 CI 那一跑），不是顺手改的。
