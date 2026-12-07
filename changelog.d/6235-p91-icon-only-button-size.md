## Added

新增 UI 基元硬闸 P91（#6235）：纯图标 `Button` 误用文字档 `size`（`xs` / `sm` / `default` / `lg`）+ `className` 静态含 `size-<数字>`（方形盒子）+ 直接子级 icon 带 `data-icon` 时阻断。文字档的 `has-data-[icon=inline-start]:pl-*` 只补左侧，`p-0` 压不住条件类，icon 必然偏心；合规出口是 `size="icon-sm"` 等方形档。动态 `size` / `className` 静态判不了，不计（与 P81 同一边界）。`check-ui-primitives` 硬闸 90 条，全库 0 命中；补正/负控用例与 §16.2.4.81。
