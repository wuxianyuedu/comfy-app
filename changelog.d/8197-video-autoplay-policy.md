## Fixed

- **视频缩略图默认全量自动循环播放**：`ViewableVideo` 默认 `autoPlay=false`、`loop=false`，
  网格 / 详情产物 / 画布结果卡只显示首帧；显式开启自动预览时按视口相交与页面可见性
  暂停 / 恢复解码。
- 用例：`src/components/ui/video-viewer.test.tsx` 覆盖默认值与离开视口暂停；
  `ResultCard.test.tsx` 覆盖画布结果卡默认不自动循环。
