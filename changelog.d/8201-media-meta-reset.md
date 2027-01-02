## Fixed

- **媒体实测尺寸/时长在 src 变化或视频失败时保留旧值**：`useNaturalSize` 与
  `ModelTestMediaPreview` 的实测读数绑定当前 `src`，切换地址、清空地址或视频加载失败后
  不再展示上一条媒体的尺寸 / 时长。
- 用例：`use-media-natural-size.test.ts` 覆盖 src 切换、空 src、视频 error；
  `ModelTestMediaPreview.test.tsx` 覆盖切换结果清空旧读数。
