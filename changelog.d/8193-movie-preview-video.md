## Fixed

- **影片节点预览被当成图片渲染为坏图**：`MediaThumbnail` 现对带 `filename` 查询参数的
  代理媒体地址按真实文件名判种类，`/api/images?filename=clip.mp4&type=input` 不再被
  误判为图片（其它带查询串地址仍保守回落 `doc`）；`ContentAssetNode` 影片分支也
  显式传 `as="video"` 并补语义化 `alt`（「视频：<名称>」）。
- 用例：`src/lib/media/media-kind.test.ts` 覆盖带查询串 mp4 URL；
  `src/components/studio/project-canvas/ContentAssetNode.test.tsx` 覆盖影片预览渲染。
