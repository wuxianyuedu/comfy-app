## Fixed

- **纯图标按钮的「图标偏心」修到根因（ISSUE #6223）**：工作流库工具栏的「列表 / 网格」
  两枚、以及 `DisplayDensityToggle` 的两枚纯图标按钮此前沿用文字档 `size="sm"` /
  `size="default"` 配 `p-0`，而文字档自带 `has-data-[icon=inline-start]:pl-*` ——
  svg 挂 `data-icon`（P81 要求）时只给**左侧**塞 6~8px 内边距，图标因此水平偏右 2~3px，
  `p-0` 压不住带 `has-data-` 前缀的条件类。现在四处一律走 icon-only 档（`icon-sm`：
  方形、无 inline-icon 内边距 hook），图标回到几何居中；`DisplayDensityToggle` 两枚
  由 30×26 的非方形盒收成 28×28 方形（图标仍是 14px，视觉大小不变）。
  回归判据：`button.test.tsx` 钉住「icon-only 档不得带 `has-data-[icon…]` hook」，
  `WorkflowLibraryList.test.tsx` / `display-density-toggle.test.tsx` 钉住调用点的档位，
  `e2e/ui-kit-gallery.spec.ts` 在真浏览器量 rect（中心差 dx=dy≈0、左右/上下内边距对称、方形）。
