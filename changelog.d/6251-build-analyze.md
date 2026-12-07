## Changed

- **构建期 bundle 报告接进 `pnpm build`**（ISSUE #6251）：Next 16.5 起 Turbopack 支持
  `next build --analyze`，报告随生产构建直接落 `.next/diagnostics/analyze/`（`index.html`
  是分析 UI，`data/` 是逐路由数据与快照）。此前只有手动 `pnpm analyze` 与
  `check-bundle-budget` 的总量判据，没有逐路由报告。
- GA 桌面档（`package-desktop.yml`）在构建后上传 `comfyapp-build-analyze` artifact（7 天，
  缺件判红）；`launch-and-build.md` §7 的体积分析一行改为 16.5 口径（旧的
  `@next/bundle-analyzer` + 强制 `--webpack` 链已随 #2538 退役）。
- 回归判据 `tests/build-analyze-report.test.ts`：build 脚本必须含 `next build --analyze`，
  且文档写明报告落点。本机读数：`pnpm build` 全链 exit 0，报告目录 88 MB、`index.html`
  与 `data/` 俱在，standalone 3007 文件 / static 3225 文件两层判据照旧全绿。
