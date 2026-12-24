## Fixed

- 升级 `package.json` 的 `packageManager`：pnpm 12.4.1 → 12.30.1（ISSUE #7342），
  修复 `pnpm#1254464`（critical，受影响 `>=12.0.0 <12.10.0`，修复版 `>=12.10.0`）。
  同步重新生成 `pnpm-lock.yaml` 的 `packageManagerDependencies` / `@pnpm/exe.*` 条目，
  并把文档里钉死的 pnpm 版本描述更新到 12.30.1。
