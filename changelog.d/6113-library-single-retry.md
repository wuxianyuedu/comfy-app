## Fixed

风格库 / 特效库单条生成失败没有「按同配方重试」出口（#6113）：`useResearchLibrary` 与 `useStyleLibrary` 各增 `retryOne(id)`，失败卡只重跑那一格；研究库默认分支与 `renderResult` 自定义分支（特效库）都透传单条重试，不再回落整批 generate。研究库整批级失败单开 `batchError` 一档（原因 + 重试），与校验提示分开渲染。脸库 / 服饰库 / 装饰库未接 `retryOne` 时保持原行为。
