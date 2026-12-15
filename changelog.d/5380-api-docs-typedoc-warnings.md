## Fixed

- 修复 GA 每日档「API 文档生成与自检」红（ISSUE #5380）：`three-page-script.ts` 的 `Plan`
  （及其递归引用的 `Primitive` / `FrameCmd`）与 `season-orchestrator.ts` 的 `Context` 是被导出符号
  引用的私有类型，typedoc 报「referenced by … but not included in the documentation」两条 warning，
  判据按 #2444 把任何 warning 判红。四个类型改为导出并补中文 JSDoc，warning 归零；本地
  `check-docs-api.cjs` 生成 + 自检通过（3811 份产物 / 530 个模块页）。补源码契约用例防退回未导出。
  判据与产物形态一字未改。\n\n
