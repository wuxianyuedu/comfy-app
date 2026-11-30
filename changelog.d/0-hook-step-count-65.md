## Fixed

- **主线钩子注释的判据计数与注册表对齐（64 → 65）**：`#5439` 在 pre-commit 的 D 组加了一步「环境变量契约」并在 `scripts/base-check/declared-hook-steps.mjs` 登记了（65 条），但漏改了钩子那句会漂的注释「D(N 个判据脚本)」；`tests/doc-check-hook-wiring.test.ts` 判的正是这个数与实际 `run` 步骤数逐字一致，于是主线基线自己红（`钩子注释写 64，实际 65`）。改的只是注释里的数，判据一字未动。
