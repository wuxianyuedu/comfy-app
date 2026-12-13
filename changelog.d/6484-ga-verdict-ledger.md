## Fixed

- **`ci-ga-verdict-*` 那 8 份模块件补登判据执行者台账，`固定结构用例` 与 `重档静态判据`
  两格才退得回绿**（ISSUE #6484，修的是 PR #6484 的 CI 红）。

  ## 症状

  PR #6484（GA run `48560654260` · sha `587096b5`）两个 job 红，红的位置都不是本 PR 改的
  那几行：

  - `test-gates` 的「固定结构用例」：`tests/gate-executors.test.ts` 三条用例红，底层命令
    `node scripts/gates/check-gate-executors.cjs` 退非 0；
  - `heavy-gates` 的「重档静态判据」：同一份 `check-gate-executors.cjs` 在 75 条里的
    「判据执行者台账」那一条红。

  ## 当场读数

  ```
  $ node scripts/gates/check-gate-executors.cjs
  判据执行者台账：8 处不一致（判据脚本共 109 份）
    ✗ 「scripts/ci/ci-ga-verdict-attribution.mjs」既不在判据表里，也没在
      scripts/gates/.gate-executor-ledger.json 的 notGates 里登记……
    （executor / hints / ids / owner / owners / probe / verdict 同形，共 8 份）

  $ node scripts/gates/base-check.mjs "判据执行者台账"
  [base-check] 结论：baseline-red（本检出 1，origin/master @ 57ba90183 1）
  ```

  ## 根因

  #6472 把 `ci-ga-verdict-status.mjs` 拆件时新增了 8 份模块件，但
  `scripts/gates/.gate-executor-ledger.json` 的 `notGates` 只登记了同批里的 7 份
  （`attendance` / `callback` / `evidence` / `judge` / `placeholder` / `readout` /
  `status` / `title`），拆出来的另外 8 份一份都没登记。这条判据是**双向**的：判据脚本
  要么有执行者、要么在 `notGates` 里写明「它是什么 + 为什么不是判据」。

  `base-check` 判 `baseline-red` ⇒ 这是**别线落进 master 的红**，与 PR #6484 自己的改动
  （自报行形状 / 认格 id）毫无关系 —— 它以 `origin/master` 为基线，从它分出的每一个
  提交都会被这一条拦住。

  ## 改法

  按同批那 7 份的**同一份措辞**登记这 8 份（字面与 `what` / `why` 逐字一致，不新造第二种
  说法）：它们都被判据 / 入口 import 或按名字调起、不另立判决、不 `process.exit`，
  判决入口仍是 `.cnb.yml` 的 `GA 回调结论回读` 格（`ci-ga-verdict-readout.mjs`）。
  插入位置保持 `notGates` 原有的字母序。

  ## 为什么不是「放宽判据」

  一个字都没松：判据仍然要求每一份 `scripts/**/*.mjs` 有归属，只是把 8 份漏登的补上。
  两条本地读数：

  ```
  $ node scripts/gates/check-gate-executors.cjs
  判据执行者台账：109 份判据脚本 —— 判定型有执行者 105、按需召唤 5、入口级登记 2 份 5 形、
  报告型自称在跑 0 ✓

  $ COMFY_AFFECTED_SEGMENT=fixed node scripts/ci/ci-affected-tests.mjs
  24 个文件 / 463 + 217 + 687 + 228 + 94 条全绿，退出码 0

  $ node scripts/ci/ci-heavy-gates.mjs --no-narrow
  [重档] 合计：红 0、没判 0、判过 75（共 75 条）
  ```
