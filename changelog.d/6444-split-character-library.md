## Changed

- **拆文件第四十三刀：`server/api/routers/character-library.ts` 716 → 三份**。
  - `character-library-helpers.ts`（156 行）：**共用件** —— 容量上限常量、标签 / 候选立绘归一、
    状态枚举 schema、工作流能力探针与批量入队链（`enqueueCharacters`），被多个 procedure 共用。
  - `character-library-generation.ts`（253 行）：**生成与对账** procedure —— 批量生图、对账回写、
    质量评分与「重生成有问题的立绘」，导出为 `characterLibraryGenerationProcedures` 对象。
  - `character-library.ts`（342 行）：查询与增删改 procedure（list / detail / history / create /
    update / delete / deletePortraits / seed）与主 router，通过 `...characterLibraryGenerationProcedures`
    展开合并生成段。

## Fixed

- **六条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 5 处
  （历史投影里 `task.prompt/status/workflowName ?? null` 三处死兜底、对账里
  `task.images?.length ?? 0` 的可选链与兜底各一处 —— `task` 是仓储读出的强类型行）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。`characterLibraryRouter` 的导出面与
调用方零改动（生成段 procedure 名与形状不变，只是从别的文件展开合并进来）。
