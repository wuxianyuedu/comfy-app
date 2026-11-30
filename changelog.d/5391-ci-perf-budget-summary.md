## Added

- **CI 性能预算读数写进摘要（ISSUE #5391）**：复用本仓已有的 bundle 预算判据（§13.5.4，#1781/#2634/#2639）与运行时预算（§11.8.1），不引入 `size-limit` / `@lhci/cli`（本仓判据更贴合"启动关键 chunk + 棘轮 + 分档出勤"口径，避免第二套量具）。新增：
  - `scripts/gates/bundle-startup-groups.cjs`：从 `build-manifest.json` 的 `rootMainFiles` + `polyfillFiles` 认出桌面壳启动关键 chunk 分组（按 manifest 声明取，不按内容哈希猜文件名），三态（ok / empty / missing）如实报读数。
  - `scripts/gates/bundle-summary.cjs`：把总量净差 + 启动关键 chunk 分组 + 判据档位写进 `$GITHUB_STEP_SUMMARY`；只出读数、不判定、不改基线，量具由判据注入（同一把尺）。
  - `check-bundle-budget.cjs` 新增 `--summary` 档（恒退 0），GA `daily.yml` 在生产构建后接一步「Bundle 体积读数（摘要，非判定）」，不进 PR 红灯（口径同 #4876 / #2634）。
  - 新增 `tests/bundle-summary.test.ts`（8 条）钉住三态解析、摘要接缝与"暂撤档不许长成已在预算内"。
