## Fixed

- **修复每日档「API 文档生成与自检」的 11 条 typedoc warning（#7867）**：`check-docs-api.cjs`
  按产物 + warning 计数判，有一条就红；这批全是「公开函数签名引用了未导出的参数 / 返回类型」
  （`X, defined in …, is referenced by … but not included in the documentation`）。按规范
  §13.5.5.2 第 2 类第一条出路逐个定性为公开契约面并导出：`RawAugmentState` / `ApiBuiltStep` /
  `ApiBuiltChain`（`reference-loader-augment.ts`）、`SynthesizeFirstFrameOpts`（`firstframe.ts`）、
  `ProviderKeyChain`（`usage-test-upstream.ts`）、`RunViewShots`（`run-action-marker.ts`）、
  `JsonFn`（`workshop-submit-video-tool.ts`）、`AnnotationGroup` / `AnnotationNote`
  （`workflow-subgraph-parse.ts`）、两处 `TextToolResult`（`workshop-content-tools.ts` /
  `workshop-patch-tools.ts`）。`type` 导出不在 `check-dead-exports.cjs` 的值导出扫描面内，
  不引入死导出；其「不覆盖孤立死类型」的边界另立 #7877 跟进。
