## Removed

- **删除没有消费者的 Sentry Edge 配置（#6332）**：Next 16 起 `proxy.ts` 默认且只支持 Node.js runtime，本仓也没有任何 `runtime = "edge"` 路由 ⇒ `src/sentry.edge.config.ts` 与 `src/instrumentation.ts` 的 `NEXT_RUNTIME === "edge"` 分支一并删除；proxy 异常由 `sentry.server.config.ts`（Node）承接。`src/proxy.ts` / 规范 §10.8 / §12.10 / `launch-and-build.md` 排障表的 Edge 说法同步改正；新增 `tests/next-proxy-runtime.test.ts` 钉「无 Edge 路由 / 无 edge 分支 / 旧配置不存在」。
