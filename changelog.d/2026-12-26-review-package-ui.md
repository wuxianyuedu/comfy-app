## Added

- **评审包 / 项目包界面入口（FR-TM-02）**：项目主页新增「评审包与项目包」区，提供「导出评审包」「导入评审意见」「导出项目包」「导入项目包」四个入口；导出触发 zip 下载并展示摘要与缺失产物，导入评审意见展示 `stale` 旧版提示、`notes` 与逐条 `errors`，导入项目包展示新项目 id 并广播刷新项目列表。tRPC 调用、文件读取与下载收在 `useReviewPackageActions` hook 中（视图层零 IO），同步移除 `trpc-surface-executors` 四条零消费登记并将 FR-TM-02 状态更新为已上线。
