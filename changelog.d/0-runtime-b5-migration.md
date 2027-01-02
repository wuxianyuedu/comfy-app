## Changed

- 公共运行时存量迁移第五批（B5 `<top>` / `launcher-core`）：剩余 16 份脚本的三形态（`spawnDirect` / `stdoutWrite` / `argvSlice`）归零；全仓待迁 16 → 0 份（待迁移面 701 份，干净 701 份），三形态基线 `spawnDirect` 9 → 0、`stdoutWrite` 10 → 0、`argvSlice` 5 → 0。
- `dev.mjs` / `start.mjs` / `standalone-runtime.mjs` / `corepack.mjs` / `node-runner.mjs` / `runtime-heal.mjs` 的同步子进程改走 `lib/proc.mjs` 的 `runCommand`（长驻 server 显式 `timeoutMs: 0`、`echo: false` 保留既有输出与预算语义）；`shell.mjs` 作为同步执行器的实现本体保留直连 child_process，以本地别名收敛实现入口避免与 `lib/proc.mjs` 成环；`install-git-hooks.mjs` 因 postinstall 沙箱单拷约束保持零仓库依赖，用本地别名与 `console.log` 消形态。
- `process.argv.slice(2)` 改走 `lib/cli.mjs` 的 `scriptArgs`，裸 `process.stdout.write` 改走 `lib/gate.mjs` 的 `writeStdout`；standalone 运行时清单同步登记新增依赖 `lib/cli.mjs` / `lib/proc.mjs`，刷新基线、生成态迁移清单，并同步相关源码锚点用例。
- 修复 `executor-host.mjs` 运行时注入链被 `atomic-write.server.ts` 顶层 `import "server-only"` 打断（`executor-cli.ts` → `app-settings.server.ts` 纯 Node 静态链加载即 throw）：保留 `.server.ts` 服务端拆件标记，去掉运行期 throw。
