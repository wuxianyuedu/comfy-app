## Fixed

- 0.2.x 安装版的所有 tRPC 接口此前返回 500 空响应：服务端加载 `playwright-core` 时缺少包根 `browsers.json`（Turbopack standalone 外部包追踪只带 `lib/**`）。
- `scripts/build/playwright-core-assets.mjs` 统一在产物层补齐该元数据；`pnpm build` 的 `standalone-link-repair.mjs` 与 `scripts/build-desktop.mjs` 都会调用，顶层包、`.next/node_modules/playwright-core-*` 与 `.pnpm` 存储层三处均覆盖。
- `check-standalone-contents.cjs` 在两层产物上强制检查 `browsers.json` 可达，缺件即阻断构建；新增单测覆盖补齐与缺件拦截。
