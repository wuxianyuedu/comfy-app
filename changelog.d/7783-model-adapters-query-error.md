## Fixed

- **模型适配：适配存档查询失败不再被当成「未配置」**：`useModelAdaptersState` 把
  `adaptersQ` 的 `isLoading` / `isError` 纳入 controller（`adaptersLoading` /
  `adaptersError`），查询失败时右栏显示「适配存档读取失败」+ 重试并禁用编辑 / 保存，
  不再以空数组播种草稿，避免覆盖服务端已有存档；`retry` 同时重取失败的那份查询。
