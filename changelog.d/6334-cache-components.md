## Changed

- **启用 Cache Components（#6334）**：`next.config.js` 顶层开 `cacheComponents: true` + `partialPrefetching: true`，PPR / `use cache` 由这一档统一接管。同批迁移：41 个 API 路由移除与新档不兼容的 `export const dynamic = "force-dynamic"` / `runtime = "nodejs"`；同步读文件 / 进程快照的 GET（schema、dev、helper、comfy 轮询）改用 `await connection()` 显式声明请求时执行，避免被预渲染成静态 GET。契约测试 `tests/next-cache-components.test.ts`；规范 §7 补一行；构建 / 单测 / e2e 读数见 ISSUE #6334。
