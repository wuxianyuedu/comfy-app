## Fixed

- **视频缩略图失败占位写死「图片不可用」**：`MediaThumbnail` 按实际渲染种类给出
  「视频不可用」/「图片不可用」可见文本与 `aria-label`；多处视频调用点补 `as="video"`
  与语义化 `alt`。
- 用例：`src/components/ui/media-thumbnail.test.tsx` 覆盖视频 / 图片失败占位文案。
