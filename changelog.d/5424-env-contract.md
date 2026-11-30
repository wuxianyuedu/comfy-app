## Added

- 新增环境变量契约判据 `scripts/gates/check-env-contract.cjs`（pre-commit D0 的
  「环境变量契约」一步与 `pnpm check:all` 的 `envContract` 档）：`src/env.js` 的
  server/client 键与 `runtimeEnv` 必须成对、每个键在 `.env.example` 有声明行、
  `src/**` 的 `process.env.NEXT_PUBLIC_*` 读取点必须在 client schema 里声明。
- 补齐 perf 采集器两枚开关的声明与文档（`NEXT_PUBLIC_PERF_COLLECT` /
  `COMFYAPP_PERF_COLLECT`）：此前只出现在代码读取处，`src/env.js` 与
  `.env.example` 都没有它们（ISSUE #5424 的当场实例）。
