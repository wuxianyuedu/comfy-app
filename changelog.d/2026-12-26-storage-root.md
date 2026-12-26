## Added

- 共享存储根可配置：产物根解析统一收口到 `scripts/launcher-core/storage-root.mjs`，优先级为 `COMFYAPP_GENERATED_ROOT` > `<appRoot>/data/storage.json`（`root` / `previousRoots`）> 默认 `<appRoot>/generated`；`src/lib/media/output-paths.ts` 仍是唯一解析出口。
- 存储根初始化标记 `.comfyapp-storage.json` 与原子写（同目录临时文件 + rename）；`artifactDiskPath` / `/api/generated/...` 在主根缺失时按 `previousRoots` 只读回退旧产物，新写只落主根。
- 一次性迁移流程 `pnpm storage:migrate --root <新根> [--from <旧根>]`（copy → 校验 → 原子切换配置 → 旧根保留只读，中断不切主根、重跑幂等）与初始化入口 `pnpm storage:init <目录>`。
- 启动预检新增存储根检查：挂载存在、初始化标记、存储根与 `data/` / `DATABASE_URL` 路径不相交且 `DATABASE_URL` 非 UNC 网络路径、同目录临时文件写 + fsync + 原子 rename 探针、剩余空间告警/不足阻断（读数失败显式告警）；失败带当前根与 `COMFYAPP_GENERATED_ROOT` 手动恢复出口，不静默回退本机。
- 补充存储根迁移、预检接线、`output-paths` 与跨语言布局单一来源测试。
