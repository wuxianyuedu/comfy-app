## Changed

- **拆文件第五十刀：`workshop/VideoStudio.tsx` 690 → 三份**。
  - `VideoStudioShared.tsx`（222 行）：**共享件** —— `Props` / `GenerateClipResult` /
    `ReworkDeps` 类型契约、`API_VIDEO_POLL_MAX_CONSECUTIVE_ERRORS` / `FPS_OPTIONS` 常量、
    `isReworkFailedShot`、以及 `reworkOneImpl` / `reworkFailedOnlyImpl` 两个重做函数。
  - `VideoStudioParts.tsx`（59 行）：**子组件** —— `ReworkRegionPickerSlot`（区域选择槽）与
    `VideoStudioEmpty`（空态），均改为箭头函数形态。
  - `VideoStudio.tsx`（433 行）：主组件 `VideoStudio`，从共享件取类型/常量/重做函数，从子组件件取
    两个渲染件。

  依赖方向单一：子组件件只依赖外部基元，不反向引用共享件；主组件依赖共享件与子组件件。

## Fixed

- **三条挂账归零**：`max-lines` 1 份、`react/function-component-definition` 3 处
  （两个子组件 + 主组件内的内联渲染件改箭头函数形态）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
