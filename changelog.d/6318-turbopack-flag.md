## Changed

- **启动器改用 `--turbopack`（#6318）**：Next 16.5 的规范旗标是 `next dev --turbopack`；`scripts/dev.mjs` 从 `--turbo` 别名切过来，`launcher-core/port-reap.mjs`、`next.config.js`、`docs/standards/launch-and-build.md` / `Comfy-APP-T3-项目开发规范.md` 的示例与注释同步；测试夹具一起改，`grep --turbo` 不再命中当前写法。`pnpm dev` 实测启动日志为 `next dev --turbopack -p 3797`，`/settings` 200。
