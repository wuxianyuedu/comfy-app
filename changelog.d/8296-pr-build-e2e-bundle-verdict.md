## Fixed

- PR 档补回生产构建与体积预算判定：GA `pr-gate.yml` 的 `test-gates` 在 Patch 覆盖率之后新增「生产构建与 bundle 预算（PR 档：next build + 体积预算判定）」，跑 `pnpm run build`（`next build` → standalone 装配 → 冒烟 → `check-bundle-budget` 硬档），构建坏、预算超在 PR 当场红，不再等每日档。
- PR 档补回关键 E2E：同 job 新增 ffmpeg 与浏览器安装两步前置及「关键 E2E（PR 档 @critical 子集）」跑 `e2e-run.mjs --grep @critical`（`COMFY_E2E_SERVER=start`）；每日档仍跑不带收窄参数的整档。
- bundle 体积预算恢复判定：`TOTALS_ENFORCED` 由 `false` 改回 `true`，gzip 总量与 chunk 文件数两条总量判据重新参与判定。基线在恢复日一次性对齐主干实测：文件数 224 → 275、gzip 2196.3 KB → 2916.8 KB（raw 9333.3 KB → 11440.4 KB）；这是 2026-10-27 基线之后两个多月累计的涨幅，认账后棘轮从此只减不增，抬高仍须 `--allow-increase` 并在 PR 贴 before/after。
- 文档同步：19 章 §19.3 增补 `bundle 体积预算` 硬闸行（PR 档 + 每日档）；13 章与 11 章测试文档改为「PR 档跑关键 E2E（`@critical` 子集）、每日档跑整档」；workflow 形态登记同步门格总账与前提设施豁免。

## 联动

- 对应单：8296

- 回归判据：GA `pr-gate.yml` 的 `test-gates` job 随本 PR 实跑「生产构建与 bundle 预算」「关键 E2E」两格；`node scripts/gates/check-bundle-budget.cjs` 默认档即硬档（超基线退 1）；`tests/check-bundle-budget.test.ts` 的恢复硬档组；`tests/standards-19-3-status-wiring.test.ts` 与 `tests/no-platform-ci-config-6.test.ts` 总账对账。
