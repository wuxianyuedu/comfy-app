## Added

- **客户端 Sentry 崩溃上报接线（台账 P0-3）**：新增 `src/instrumentation-client.ts`（Next 自己加载的客户端入口，不经 `register()`），读 `NEXT_PUBLIC_SENTRY_DSN`、未配时 no-op（与服务端 `SENTRY_DSN` 同口径），配了即启用浏览器侧崩溃上报；`ErrorBoundary.componentDidCatch` 改为真调 `Sentry.captureException`（`onError` 出口保留、`try/catch` 不承重）。两处按 07 §7.18.2.1 脱敏：`beforeSend` 先删 cookie / authorization，再对文本承载字段就地擦 PEM / JWT / 高熵串（复用 `redactSecretShaped`）；`src/env.js` client schema 与 `.env.example` 补 `NEXT_PUBLIC_SENTRY_DSN`。补对应单测与规范口径更新；`check-production-reachability.mjs` 的 Next 入口面补认 `instrumentation-client.ts`（Next 16 自己加载的客户端入口，不经 register）。
