## Changed

- **拆文件第十九刀：`comfyui/raw.ts` 768 → 三份**。
  - `raw-shapes.ts`（209 行）：raw（UI 格式）工作流的**形状契约与收窄守卫** ——
    `RawWorkflow` / `RawNode` / `RawNodeInput` / `RawDefinitions` / `RawSubgraphDef` /
    `ApiWorkflowNode`，以及子图定义内部那两张 zod schema（外部输入边界，规范 §5.5）。
  - `raw-object-info.ts`（234 行）：`/object_info` 的**类型契约与两级缓存** ——
    全量抓取（5 分钟正缓存 + 30s 负缓存 + 在途去重）与按类抓取（ISSUE #5641），
    加上「缓存状态」那个只读读数。
  - `raw.ts`（362 行）：入口 —— 原样转出前两份，再留 `extractPositions`（节点坐标）与
    控件名顺序那一族（哨兵插入 / `pairWidgetValues` / `mapWidgetValuesByOrder` /
    `resolveWidgetOrder` / 内置兜底表）。

  方向单一：形状契约与抓取各自成模块，入口做坐标与控件顺序的还原（读前两份），
  没有任何反向边。`~/lib/comfyui/raw` 的路径与出口名零改动。

## Fixed

- **三条挂账归零**：`max-lines` 1 份；`no-underscore-dangle` 6 处（三个 `/object_info`
  缓存槽原本带前导下划线，拆进 `raw-object-info.ts` 后已是模块私有，直接改成
  `objectInfoCache` / `objectInfoClassCache` 这一族无下划线名，注释里的引用同步改）；
  `typescript/no-unnecessary-condition` 4 处（`inp?.widget` 的 `?.` 去掉 ——
  `inputs[]` 的元素恒非空；`nodes[]` 与子图内层那三处 `n &&` / `!wrapper` / `inner &&`
  是**外部 JSON 的 null 元素防御**，按既有口径留守卫 + 行内理由）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
