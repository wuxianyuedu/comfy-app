## Fixed

- **资产库：内部键不计入生成参数**（#7818）：手工上传只带 `sourceKey` 的资产不再被判定
  「参数完整 · 可 1:1 复现」，详情参数表不再展示内部 `sourceKey` 行；参数派生收口到
  `src/lib/media/asset-params.ts`。
