## Fixed

- PR 档 patch coverage 的分母改为 `src/**` ∩ `coverage.include`，与 vitest 收集面同源；不在 `coverage.include` 量程内的改动文件单列为「不在覆盖率量程内」，不再被折成「读数缺失 100% 未覆盖」而判红。
- 保留量程内文件「lcov 整份缺失 = 全部改动行未覆盖」的判据；补测试钉住量程外文件、量程内缺失与 CLI 读数。
