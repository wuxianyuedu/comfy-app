## Fixed

- **模型适配：切模型加载期间不再按空数组播种**：`seedAdapterDraftIfNeeded` 在存档查询未就绪且
  无缓存草稿时保持 loading，不先拿空数组写 baseline / draft；查询晚到或缓存草稿先到时，
  以服务端存档更新 baseline，并把未保存草稿按「基于最新存档」合并（保留原存档模式与新增模式），
  同时首段播种也写入 `baselineCacheRef`。
