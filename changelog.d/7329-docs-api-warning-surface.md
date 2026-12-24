## Fixed

- **每日档「API 文档生成与自检」的四条 typedoc warning 清零（ISSUE 7329）**：daily 档在 `check-docs-api.cjs` 判红（typedoc 报 0 errors / N warnings 即红，§13.5.5.2 的「warning 是产物质量唯一读数」口径）。红面随主干前进换过一批符号，逐个定性走三条既定出路：
  - **该导出的导出**（公开函数 / 导出类型的签名引用了私有类型，文档收不进）：`ShotPromptInput`（buildShotPrompt 入参）、`ContractEntry`（ToContractValuesArgs.entries）、`PromptPatch`（nextPromptOverride 入参）、`OverrideShot`（resolveShotPrompt 入参）——与 `ReaperGlobal` 先例同一刀形；均为 type 导出，零消费导出硬闸不看 type，无新增账。
  - **刻意不收的用 typedoc 口径收口**（值面不进公开 API，导出反而触发零消费导出硬闸）：评审档内部校验表 `reviewRubricSchema` / `reviewRubricDimensionSchema` / `reviewScoreAnchorSchema`（公开契约已是其 `z.output` 类型别名）与 comfyui 模板层的占位名单 `NUMERIC_PLACEHOLDERS`（公开面是 `NumericPlaceholder` 类型），四条进 `typedoc.json` 的 `intentionallyNotExported`（既有五条目同族先例）。
  - 验证：`node scripts/gates/check-docs-api.cjs` 全量生成 + 自检 0 warning 转绿（5403 份产物 / 833 个模块页）。
