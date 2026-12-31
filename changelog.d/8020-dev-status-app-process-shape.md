## Fixed

- **`dev:status` / `dev:clean` 不再把命令行里恰好带检出路径的任意进程当成开发实例**（#8020）：新增 `isAppInstanceCmdline`，在 `cmdlineBelongsToRoot` 的路径边界之上要求进程属于本仓应用进程形态（编排器 `scripts/dev-launcher.mjs`、`scripts/dev.mjs` / `start.mjs`、`next dev|start`）。`processesOfRoot()` / `attributeProcesses()` 只归入这类进程，端口仍只作展示字段；`reapInstanceTargets()` 回收前复核改用同一判据，带检出路径的 `rg.exe`、编辑器等纯查询 / 编辑类进程既不计入实例内存，也不会进入 `dev:clean --apply` 的回收面。
