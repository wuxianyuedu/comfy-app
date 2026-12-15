## Changed

- **拆文件第二十三刀：`studio/queue/QueueMonitorParts.tsx` 737 → 四份**。
  - `QueueOverviewParts.tsx`（280 行）：**总览区** —— 分区标题、四张读数瓦片、状态 chips、搜索框。
  - `QueueRowParts.tsx`（369 行）：**行与参数表** —— 一条度量、展开后的输入参数表，以及队列那一行
    本身（`QueueRowLine`）。
  - `QueueRunningDetails.tsx`（104 行）：**运行详情** —— 统一输入 / 请求信息 / 生成进度 /
    执行日志 / 请求返回四块读数。
  - `QueueMonitorParts.tsx`（8 行）：入口 —— 原样转出前三份，消费方的路径与出口名零改动。

  依赖方向单一：入口 → 三个呈现件；运行详情读参数表，反向没有边。

## Fixed

- **四条挂账归零**：`max-lines` 1 份；`react/function-component-definition` 6 处（六个组件改成
  `const X = ({…}) => {…}`；`QueueRowLine` 那处先命名箭头再用 `memo` 包 ——
  `memo(function X(){…})` 是命名函数表达式、`memo((…) => …)` 又缺 displayName，两头都成立）；
  `curly` 1 处；`typescript/no-unnecessary-condition` 2 处（四条 metric 的 `title` 都有值，
  `title ? <Hint> : card` 的假分支收成恒包 Hint；`onToggleParams?.()` 在守卫分支里已收窄成非空）。
- `filename-case` 3 处按既有裁决登记：三份拆出来的新文件同样是 PascalCase 组件文件
  （R1 要 PascalCase、`filename-case` 要 kebab，两条在组件文件上互斥）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
