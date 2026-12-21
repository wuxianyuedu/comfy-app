## Added

- **PR 事实段加「判据与豁免读数」小节**：`pnpm ship` 拼的 PR 正文（`buildPullBody`）在给定 `facts` 时多一节——判据读数（本地提交门槛只跑形态档 D0，组 A/B/C/D 的执行者是平台 PR 流水线）、豁免增量（oxlint-disable 指令 / `@ts-nocheck` / `.skip` 族 / `catch-ignore` 标记 / `coverage-exempt` 标记 逐族 +N/−M）、规模（文件数与增删行，不含锁文件与生成物）；读数由新纯函数模块 `scripts/ship/ship-diff-facts.mjs` 从 `git diff --unified=0` 现量，不给 facts 时输出与从前逐字节相同。
- **豁免净增闸挂进 `prepare-commit-msg`**：新 `scripts/gates/check-exemption-growth.cjs` —— 本次暂存 diff 的豁免净增 > 0 而提交信息里没有单号（`#N` / `对应单：N` / `单号 N` / `ISSUE #N`）即退 1 并点名涨的族；净增 ≤ 0 放行；`--amend` / 合并消息跳过。AGENTS.md 硬规则 7 末尾补一句可核的话；自测 `tests/ship-diff-facts.test.ts`。
