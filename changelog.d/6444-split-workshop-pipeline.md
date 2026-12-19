## Changed

- **拆文件第四十一刀：`workshop/hooks/use-workshop-pipeline.ts` 719 → 三份**。
  - `use-workshop-pipeline-types.ts`（150 行）：**控制器形状与抽取会话类型** ——
    `WorkshopPipelineController` / `ExtractSession` / `ExtractSessionActions` 三个纯类型叶子，
    被主 hook 与抽取 hook 共同引用，住叶子避免成环。
  - `use-workshop-pipeline-extract.ts`（76 行）：**抽取会话 hook** —— `EXTRACT_LOG_MAX_ENTRIES`
    与 `useExtractSession`，只依赖类型叶子与日志客户端，不碰管线控制器。
  - `use-workshop-pipeline.ts`（524 行）：草稿存储层、`UseWorkshopPipelineOptions`、
    `useWorkshopStageCursor` 与主 hook `useWorkshopPipeline`，并按原路径转出类型与
    `useExtractSession`。

## Fixed

- **一条挂账归零**：`max-lines`（719 → 524 / 150 / 76）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
`~/components/workshop/hooks/use-workshop-pipeline` 的导入面零改动（控制器类型与
`useExtractSession` 都从入口转出）。
