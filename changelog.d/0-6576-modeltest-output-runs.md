## Fixed

- **测试模型 · 产物区与运行记录一组体验修正（#6576）**：
  1. **产物卡去掉重复身份 chip**：右栏「产物」头部此前把 `图片 · T2I · Flux3 Image Klein · 磁盘`
     当副标题重复了一遍（中栏「统一输入」已显示同一串）；现在头部只留「产物」标题。
  2. **图片 / 视频产物显示自然尺寸**：产物预览下方新增「宽 × 高」读数，视频再带「· 时长」
     （复用 `readNaturalSize` / `formatDurationMs`，渲染时从媒体元素读，读不到不摆 0×0；
     不改 `ModelTestResult` 落库结构）。
  3. **运行记录 A/B 对比能看到结果**：勾选两次运行后，参数表之上并排给出两次运行的产物
     （图 / 视频带尺寸，对话给文本片段）。
  4. **运行记录新增「查看」按钮**：与「按此参数重跑」并存 —— 点它把该次运行的用途 / 模式 /
     模型 / 参数 / 参考图 / 产物 / 结束状态整份载入界面，且不发起新生成（查看语义会带回参考图，
     与重跑的「不静默带旧图」刻意相反）。

## Changed

- `ViewableImage` 新增可选 `onLoad` 透传到底层媒体元素（读自然尺寸用，与 `MediaThumbnail` 同口径）。
- `useReferenceImageGroup` 新增 `replaceAll(urls)`（「查看该次运行」把历史参考图带回表单）。
- 把自包含的 `useTestCatalog` 从 `hooks/use-model-test.ts` 抽到 `hooks/use-model-test-catalog.ts`
  （§12.13 / R5 收缩棘轮：主 hook 越过推荐规模；`use-model-catalog` / `use-model-test-tree` 的引用同批改到新模块）。
