## Added

- 受控返修接线（#5600，#5506/#5593 续）：VideoStudio.reworkFailedOnlyImpl 与单镜
  eworkOneImpl 产出 planRework 后
  ecordReworkVersion(plan) 落 G-QA-VER 新版本（父=原版本、不覆盖原产物、不抹历史），再复用 generateClip；新增
  ecordReworkVersion（controlled-rework-store.ts）。
- 单镜受控返修 UI：VideoQualityPanel 每个返修项 单镜重跑/局部重绘/放大修复/换 seed/换模型保留构图；local-redraw → ReworkRegionPicker canvas 框选归一 0~1
  egion；
  eseed/swap-model 只动 seed/model 保留构图/参考图/模式；不发起额外 IO。
- controlled-rework-store.test.ts + ReworkRegionPicker.test.tsx + VideoQualityPanel 用例。
