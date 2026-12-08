## Changed

- **启用 Next 16 稳定键 `typedRoutes`（#6324）**：`next.config.js` 开 `typedRoutes: true`，`Link` / `router.push` 的内部路由按生成的路由表做编译期校验；`pnpm typecheck` 前置 `next typegen`（顺序：清陈旧 → 生成 `.next/types` → `tsc --noEmit`），干净检出也有路由类型。`tsconfig.json` 的 include 覆盖 `.next/types/**/*.ts` 才能让生成的 `link.d.ts` 进程序，契约测试 `tests/next-typed-routes.test.ts` 守住这三件事；文档 `launch-and-build.md` §7 补一行。
