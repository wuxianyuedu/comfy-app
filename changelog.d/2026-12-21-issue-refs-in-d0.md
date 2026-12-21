## Changed

- **硬规则 34 的判红形态进 D0**：`.githooks/pre-commit` 的 D0 加一步 `仓库内容不留 tracker 号（新增行）`（`node scripts/gates/check-issue-refs.mjs --staged`）——纯文本、零网络、只看本次暂存新增行；此前它只在每日档跑 `--all` 读数档，「提交前人工跑」不是执行者。同批：`scripts/base-check/declared-hook-steps.mjs` 的 `DECLARED_D0_STEPS`、13 章的 ✅ 注册表清单、`tests/doc-check-hook-wiring.test.ts` 的 `FORM_PREPASS`；从 `.gate-executor-ledger.json` 的 `onDemand` 与 `.on-demand-duties.json` 摘掉 `check-issue-refs` 的按需登记（有了执行者，台账那条是过期负债）。
- **停用门禁自测台账补到期单号**：`SUSPENDED_GATE_TESTS` 每条加 `dueIssue: 7148` 与 `dueBy: "2026-03-31"`（恢复跟踪单 #7148）；自测加两条断言（`dueIssue > 0`、`dueBy` 为 `YYYY-MM-DD`）。
