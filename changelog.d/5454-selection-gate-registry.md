## Fixed

- **选中态判据补登记进 D 组应然注册表**：上一笔把 `selection-tone-uses.cjs` 加进 `run_group D`，漏了 `scripts/base-check/declared-hook-steps.mjs` 的 `D_STEPS` 那一行 —— `tests/commit-gate-tier.test.ts` 的双向对账（钩子 ⇄ 注册表）当场报「钩子里有「选中态形状」而注册表里没有」。补上 `"选中态形状(选中用框不用品牌底)"` 之后，总数的**唯一出处**（注册表派生的 66）与钩子里实际的 66 步重新一致，判据本身一字未动。
