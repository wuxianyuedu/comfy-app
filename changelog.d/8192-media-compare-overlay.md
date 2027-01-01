## Fixed

- **MediaCompare 分隔线 / 叠合档结果图不可见**：两张 `MediaThumbnail` 此前都在普通流里占满容器，
  第二张结果图被挤到下一行并被 `overflow-hidden` 裁掉；现在两档都定位为 `absolute inset-0`
  叠放同一区域，原图与结果图对比恢复正常。
- 用例：`src/components/ui/media-compare.test.tsx` 覆盖两档同层定位与同父容器。
