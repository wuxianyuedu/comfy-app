## Changed

- **Turbopack dev 持久缓存改为观察期默认开启（#6309）**：`experimental.turbopackFileSystemCacheForDev` 默认开（16.5 自动磁盘缓存清理依赖它），`COMFY_TURBOPACK_DEV_CACHE=0` 才关；`scripts/dev.mjs` 启动念一行观察期提示（回退 / 上报入口）。新增 `pnpm dev:cache:report [--note <现象>] [--post]`：采集平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志尾部，默认落 `.tmp/dev-cache-report.md`，`--post` 走 `pnpm ship --comment` 评论到 ISSUE #6309；`tests/next-config-turbopack-cache.test.ts` 改判「默认开 / 只认 0 关」，新增报告工具用例。
