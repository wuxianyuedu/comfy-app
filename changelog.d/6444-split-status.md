## Changed

- **拆文件第五十四刀：`comfyui/status.ts` 748 → 三份**。
  - `status-types.ts`（50 行）：**类型契约** —— `ComfyRuntimeSnapshot` / `SnapshotGlobal` /
    TTL 常量，以及 `comfyRuntimeSnapshotV1` 的 globalThis 声明。
  - `status-probe.ts`（501 行）：**探测层** —— 启动器命令行候选 / 注册启动器读取 /
    设置命令提取 / 端口归属分类 / 端口快速解析 / 绑定子进程 PID 读取 / `snapshotOnce`
    全流程快照采集。
  - `status.ts`（145 行）：入口 —— `getComfyRuntimeSnapshot` / `resetComfyRuntimeSnapshot`
    的缓存与在途去重编排，以及三份的原样再导出。

  依赖方向单一：探测层是叶子（不反向依赖入口），入口读探测层的快照函数与类型契约。

## Fixed

- **四条挂账归零**：`curly` 2 处（`??=` 与 `??` 改为显式赋值）、
  `no-underscore-dangle` 3 处（`__comfyLifecycle_v1` / `__comfyRuntimeSnapshot_v1`
  去掉前导下划线，改 `comfyLifecycleV1` / `comfyRuntimeSnapshotV1`，与 lifecycle-state.ts
  的既有命名一致）、`no-unnecessary-condition` 2 处（命名组捕获的 `?.`、
  `comfyuiPath?.trim() ?? ""` 在 `string` 类型上的死分支）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
