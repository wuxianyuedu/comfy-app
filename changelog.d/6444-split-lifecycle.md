## Changed

- **拆文件第九刀：`comfyui/lifecycle.ts` 887 → 三份 + 入口**。
  - `lifecycle-types.ts`（27 行）：`ComfyUiStatus` / `EnsureResult` 契约。
  - `lifecycle-state.ts`（215 行）：进程内状态簿 —— `st` 单例、四个时间窗口常量、状态缓存、
    以及「标记 / 读取 / 清除」一族小函数。
  - `lifecycle-status.ts`（225 行）：状态派生与探测（`probeComfyUi` → `computeComfyUiStatus` →
    `deriveAndLatch` → `getComfyUiStatus`）。
  - `lifecycle.ts`（499 行）：`stopComfyUiProcess` / `ensureComfyUiReady` / `startOnce` /
    `openComfyUi`，公开面原样转出。

## Fixed

- `max-lines` 1 条、`no-unnecessary-condition` 1 处随拆分归零（外部设置文件的 `comfyuiPath ?? ""`
  留守卫 + 理由）。
- `no-underscore-dangle` 4 处随两个 globalThis 键改路径（`lifecycle.ts` → `lifecycle-state.ts`）。
- `ensureComfyUiReady` 组装的 `LaunchHost` 显式交出 `st` 与 `clearComfyStopping`：拆出状态簿后
  它们不再是同文件闭包变量，宿主契约必须照实给。
