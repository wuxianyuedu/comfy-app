## Changed

- **拆文件第三十九刀：`workshop/workflow-encapsulation.ts` 725 → 四份**。
  - `workflow-encapsulation-types.ts`（109 行）：**形状契约** —— `WorkshopExposedValues` /
    `SizeSpecValue` / `EncapsulatedInputs` 三个共享类型（被其余三份读，住叶子避免成环）。
  - `workflow-encapsulation-values.ts`（218 行）：**对外值读写** —— `referenceSlotOf` /
    `exposedValueOf` / `withExposedValue` / `pruneEmptyExposedValues` 四件。
  - `workflow-encapsulation-duration.ts`（123 行）：**时长口** —— 端口单位判定、候选匹配、
    时长值折算、`negativeAsPositiveText`。
  - `workflow-encapsulation.ts`（381 行）：入口 —— 对外值 → 契约口 id → 值的装配
    （`toContractValues` / `buildEncapsulatedInputs`）与 unmatched / 拦截组合的用户口径，
    加上三份的原样再导出。

## Fixed

- **两条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 1 处
  （时长端口名判定里的 `?? ""` —— 按既有口径保留为外部 JSON 边界的空串兜底，加行内理由）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。`~/lib/workshop/workflow-encapsulation`
的导入面与调用方零改动（入口按原路径转出，`import type` 从拆分件显式取一次以进入作用域）。
