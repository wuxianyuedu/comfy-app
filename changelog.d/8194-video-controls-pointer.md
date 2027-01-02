## Fixed

- **视频查看器放大/元数据未就绪时劫持原生控件**：`useMediaZoomPan` 的 pointerdown 目标落在
  `video[controls]` 上时不再启动拖拽、不再捕获指针，播放/进度/音量/全屏的点击与拖动
  序列不再被画布手势吃掉。
- 用例：`src/components/ui/video-viewer.test.tsx` 覆盖放大后与元数据未就绪时在视频控件上
  按下不启动拖拽。
