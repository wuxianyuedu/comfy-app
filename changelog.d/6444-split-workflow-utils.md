## Changed

- **拆文件第三十一刀：`studio/workflow-utils.ts` 784 → 四份 + 入口**。
  - `workflow-utils-display.ts`（226 行）：**展示层换算** —— 包名启发式、便签标题、
    标题栏高度、伪毛玻璃兜底色、widget 值的渲染（两套同形）、值单元格取色、标签修剪。
  - `workflow-utils-color.ts`（99 行）：**颜色换算** —— hex → rgba、提亮、混色、解析。
  - `workflow-utils-graph.ts`（331 行）：**原始图 → 边与端口** —— `inferOutputTypeAll` 静态表、
    `buildEdges` 与三个下游投影（输入源 / 已连输出 / 源输出名推断）。
  - `workflow-utils-layout.ts`（147 行）：**布局** —— 最长路径拓扑排布、分组嵌套深度。
  - `workflow-utils.ts`（13 行）：入口，四份原样再导出（导入面零改动）；新代码请直接 import
    对应那一份。

## Fixed

- **两条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 4 处。
  - `renderSubgraphWidgetValue` 末段的 null 判断与类型联合被上面两条分支吃干净（读成恒假），
    删掉后行为不变（仍返回空串）。
  - `computeKahnLayout` 的 `Record<number, Array<string>>` 索引读出来是「必有数组」，`||=`
    被判恒真 —— 换成 `Map` 后「没有就先建一个」是真分支，行为不变。
  - `detail.rawNodes ?? []` 是**真**守卫（该字段可为 null），留着的那个多余 `?.` 在回调项上。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
