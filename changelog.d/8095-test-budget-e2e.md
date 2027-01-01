## Fixed

- **`test:budget` 的规模盘点补上 e2e 层**（§11.31）：`scripts/affected-tests/test-layers.mjs` 新增
  `isE2eSpec()` / `collectE2eSpecs()` 枚举 `e2e/` 下的 Playwright spec（与 `collectTestFiles` 同一套
  遍历规则），`test-budget.mjs` 的 `measureTestFiles` 与 `findAssertionlessCases` 从此取**同一份文件
  全集**（vitest 三层 + e2e）。`byLayer` 多一档 `e2e`，`--top` 与 `overLarge` 因此能看到
  `e2e/critical-flows.spec.ts` 这类超大 spec；输出分层行与规范 §11.31、指南 `TESTING.md` 同步说明盘点面含 e2e。
- 自测补三条：`measureTestFiles` 认 e2e 层且不把 `e2e/global-setup.ts` / support 里的非 spec 计进来、
  规模盘点与无断言扫描取同一份全集、`collectE2eSpecs` 与 vitest 两层枚举互不重叠。
