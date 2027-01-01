## Added

- **平台重档样本自动落盘与一条命令刷新**：GA 的 `heavy-gates` job 以
  `ci-heavy-gates.mjs --json-out` 写出 `.tmp/timing/comfy-platform-heavy-timing.json`，随诊断产物
  `pr-gate-heavy-gates` 上传（`if: always()`，绿跑也带）；新增 `pnpm gates:roi:refresh`
  （`scripts/gates/refresh-heavy-timing.mjs`）通过 GitHub API 找最近一次未过期产物、`gh run download`
  取回并校验后写入 `.tmp/timing/` 缓存。
- **`pnpm gates:roi` 默认合并三份来源**：没有 `--heavy-json` 时自动读上述缓存文件；缺缓存或形状不对
  时输出表补一行刷新命令与文件路径提示，缺样本仍按「未测量 / 无样本」念、不折成 0。

## Changed

- `gate-roi.mjs` 的读数装配（步骤 / 用例权重 / 维护热度 / 采样 / 排序 / 渲染）拆到
  `scripts/gates/gate-roi-parts.mjs`，`ci-heavy-gates.mjs` 的命令面（剥旗标 / 换判决面 / 按面收窄）
  拆到 `scripts/ci/ci-heavy-gates-argv.mjs`（主入口原样再导出，行为不变）。
- 规范《CI 门禁与失败排查》的门禁 ROI 一节补充自动链路、刷新命令与缓存路径；跨平台动作对照表补 `pnpm gates:roi:refresh` 一行。
- 同步刷新 `scripts/lib/runtime-migration-metrics.json` 的 `after.totalLines`（`ci-heavy-gates.mjs` 拆分后的现算值）。
