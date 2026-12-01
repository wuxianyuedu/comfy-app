## Added

- **应用内统一视频查看器**（#5556）：历史任务卡封面、任务详情产物与资产库的
  视频不再只有循环缩略图 —— 新增 `ui/video-viewer` 的 `VideoViewer` / `ViewableVideo`
  （与 `ui/image-viewer` 同构的通用出口）：点缩略图打开弹窗，原生控件负责播放 /
  进度 / 音量 / 全屏，头部显示标题、原始像素尺寸与时长，Esc / 点遮罩 / 关闭按钮
  统一关闭；加载失败走「视频不可用」兜底。
  接入点：`HistoryTaskCard` / `HistoryDetailModal` / `AssetCard` / `AssetDetailModal`。
  同批补 `video-viewer.test.tsx` 与历史、资产用例，更新产品需求 FR-GN-05 / FR-GN-06 /
  FR-AL-01 / FR-AL-03 的验收口径。
