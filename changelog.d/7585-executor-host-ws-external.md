## Fixed

- `buildExecutorHostBundle` 会把产物 `node_modules` 缺失的 external 包（`ws`）从仓库实体拷入 standalone；`smoke-executor-host-standalone` 改为按 `targetDir/node_modules/<pkg>/package.json` 判在位，不再被仓库父目录 `node_modules` 误判可解析。修复安装包中执行器宿主 `Cannot find package 'ws'` 启动即崩/无限重启，`tests/executor-host-artifact.test.ts` 锁住两处形状（#7585）。
