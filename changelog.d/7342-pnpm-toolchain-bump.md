## Fixed

- 升级 `package.json` 的 `packageManager`：pnpm 12.4.1 → 12.30.1（ISSUE #7342），
  修复 `pnpm#1254464`（critical，受影响 `>=12.0.0 <12.10.0`，修复版 `>=12.10.0`）。
  同步重新生成 `pnpm-lock.yaml` 的 `packageManagerDependencies` / `@pnpm/exe.*` 条目，
  并把文档里钉死的 pnpm 版本描述更新到 12.30.1。
- `scripts/lib/package-bin-entry.mjs` 认 pnpm 12.30 起的新垫片写法：`# cmd-shim-target=`
  改为相对路径（按垫片目录解析），sh 垫片的目标写成 `"$basedir_abs"/'../…'`；
  不认这两种写法会让 `oxlint` / `tsc` 等本地 CLI 解析不到包真身入口。
