## Fixed

- PR #6372 的「已清零 oxlint 规则集」两格（暂存面快检 + 41 条全仓 0 命中）红了同一处：
  `tests/no-platform-ci-config.test.ts` 里那句断言的消息参数用了模板串，而串里没有任何
  插值（`typescript/no-unnecessary-template-expression`）。改成把 `state` 直接传下去：
  判据（`.cnb.yml` 里那两种 `pr_check` 档位都在场）一字未改。
