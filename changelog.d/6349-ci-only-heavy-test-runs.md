## Changed

- 规范 §11.28 与 AGENTS.md 同步写明「重活只跑 CI」：`pnpm run test:coverage`、不带参数的 `pnpm test:e2e`、`pnpm build` 这类分钟级整档即使只为拿读数也不在本机起；覆盖率数据从 CI 的 `daily` / `oneshot-unit` 日志与产物取，本机只跑点名文件隔离定性（#6349）。
