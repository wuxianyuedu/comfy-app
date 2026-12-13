## Added

- **测试模型运行记录每行显示产物缩略图（#6597）**：每行此前只有文字（状态 / 时刻 / 耗时 / N 项参数 /
  提示词），扫记录时看不到那次生成的产物长什么样。现在在勾选框之后加一枚 `size-12` 产物缩略图：
  图片 / 视频给小方图（复用 `MediaThumbnail`，`object-cover`），对话给「回复」色块，无产物（失败 /
  取消）给虚线占位。缩略图组件 `RunRowThumb` 落在 `ModelTestMediaPreview.tsx`（同族媒体预览件，
  顺带把 `ModelTestRunHistory.tsx` 收在 max-lines 400 以内）。不改取数、不改数据结构；点「查看」仍可载入完整产物。
