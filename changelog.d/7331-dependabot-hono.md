## Fixed

- 升级 `hono` 4.13.16 → 4.13.26（ISSUE #7331）：Dependabot low 告警 #48
  （GHSA-fchq-xxfc-3c5m）—— AWS Lambda 适配器把未校验的 `Host` 头拼进请求 URL，
  ALB 后造成路径混淆。hono 由 `@modelcontextprotocol/sdk` / `@hono/node-server`
  传递引入，经 `pnpm-workspace.yaml` 的既有 override `hono@4` 升到最小可达修复版。
