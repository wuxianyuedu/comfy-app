## Changed

- 覆盖率门槛由逐文件登记收敛为三层策略：全局底线 `src/**`、核心领域目录（server 与 lib 每个子域）、少量关键文件（lifecycle / reaper / browser-io 等 8 个核心模块）；UI 组件与脚本编排不再设逐文件百分比门槛，只保留覆盖率上报。
- 新增唯一手工清单 `scripts/gates/coverage/layer-inventory.mjs` 与同步器 `scripts/gates/coverage/sync-thresholds.mjs`（`pnpm coverage:layers --report <coverage-summary.json>`）：从 CI 报告读取实测值，生成/收紧 `thresholds-layer-*.mjs`，默认只读、`--write` 只做初始化或向上收紧，不在本地强跑全量覆盖率。
- 删除旧的三份逐文件门槛表（原 161 条收敛为 44 条分层桶）；`vitest.config.ts` 改读 `thresholds-layered.mjs`，保留 `COVERAGE_THRESHOLDS` 具名导出与现有读数 / 覆盖面判据入口。
- 覆盖率棘轮签字表新增收敛迁移记录（旧桶并入 `src/**` 全局底线，并按 CI 报告修正陈旧目录门槛）；棘轮支持 `consolidatedFrom` / `consolidatedTo` 签字形态。
- 同步更新覆盖率门槛覆盖面判据、相关测试与规范文档（§11.7 / §18.6）。
