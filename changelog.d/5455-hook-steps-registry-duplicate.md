## Fixed

- **钩子步骤注册表重复登记让合并态总数漂移**（ISSUE #5455 / PR #5451 CI 红）：`#5433` / `#5437` 那一张单被两次并入 —— `#5447` 已把它并进 `master`，PR #5451 是同一诉求的重复分支，两边各自在 `scripts/base-check/declared-hook-steps.mjs` 的 `D_STEPS` 里登记了「品牌浅底用法(结构性表面不得用品牌色当面)」，且位置不同（一处夹在「主题色扫描」之后、一处落在数组末尾），git 三方合并识别不出是同一行 ⇒ `DECLARED_STEPS` 变 66 而钩子只有 65 步，`tests/commit-gate-tier.test.ts` 的「总数由注册表派生」当场红（`expected 64 to be 65`）。删掉 PR 侧那一份、保留 `master` 末尾那份，登记回到一处。
- **钩子注释里的 D 组步数对齐实际**（同一张单）：`.githooks/pre-commit` 的「D(N 个判据脚本)」此前写 64，实际 65 步（`#5447` 加了「品牌浅底用法」却漏同步这个会漂的数），`tests/doc-check-hook-wiring.test.ts` 判的正是注释里的数与实际 `run` 行数逐字一致。改成 65。
