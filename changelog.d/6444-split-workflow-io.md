## Changed

- **拆文件第四十七刀：`studio/workflow-io.ts` 672 → 四份**（纯函数模块，按职责切）。
  - `workflow-io-controls-infer.ts`（221 行）：**控件推断** —— 类型常量集（`LINK_ONLY` /
    `IMAGE_TYPES` / `VIDEO_TYPES`）、`hasDeclaredType` / `isNumericPinName` /
    `inferControlFromName` / `isUploadPinName` / `typeDisplay` / `controlForEntry` /
    `numericBounds`。
  - `workflow-io-split.ts`（184 行）：**标签与拆分** —— `readIoKey` / `isSamePin` /
    `isMachineAliasName` / `ioLabel` / `splitWorkflowIO`。
  - `workflow-io-modes.ts`（235 行）：**模式过滤与默认值 / 必填** —— `cliOutputNodeId` /
    `filterVisibleInMode` / `outputTargetKind` / `defaultInputValues` / `reconcileInputValues` /
    `mergeRefreshedDefaults` / `toWorkflowInputsPayload` / `isInputFilled` /
    `getMissingRequiredInputs`。
  - `workflow-io.ts`（98 行）：入口 —— 原转出 + 三叶子的转出 + 尾部 `workflow-io-groups` 转出。

  依赖方向单一：控件推断 ← 标签拆分 ← 模式默认，无环。

## Fixed

- **一条挂账归零**：`max-lines`（672 → 98 / 235 / 221 / 184）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
`~/components/studio/workflow-io` 的导入面零改动（三叶子的公开符号都从入口转出）。
