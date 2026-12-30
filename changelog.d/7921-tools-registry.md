## Changed

- 新增唯一入口注册表 `tools/tools.registry.json`，统一登记工具 id、分组、标题、说明、平台、双击入口、参数与执行目标（Node / PowerShell / pnpm）。
- 新增统一调度器 `scripts/devtools/tool-dispatch.mjs` 与注册表生成/校验器 `scripts/devtools/tools-registry.mjs`；27 个 Windows 双击 `.ps1` 入口改为生成式薄壳，只负责定位仓库根、调用 dispatcher 并透传退出码。
- `tools/toolbox` 目录优先从注册表构建，不再手写入口列表；`check-ps1-consistency` 增加注册表完整性与生成物一致性校验。
- 新增 `pnpm tools:sync` / `pnpm tools:check`；启动桌面、快捷方式、耗时账查看等参数/启动逻辑收敛到 `scripts/devtools/` 下的 Node 实现。
