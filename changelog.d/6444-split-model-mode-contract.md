## Changed

- **拆文件第二十五刀：`workshop/model-mode-contract.ts` 813 → 三份**。
  - `mode-contract-inputs.ts`（196 行）：**输入口** —— 输入口类型表（label 一律取自
    `workflow-exposed-params`）、自定义口形状、id 判定，以及「追加 / 移动」这两组纯编辑操作。
  - `mode-contract-shape.ts`（412 行）：**契约形状与注册表** —— `ModeContract` 的类型、必备口的
    推导与批设、入库 JSON 的归一化（`parseModeContracts` 与两个解析块）、「改没改过」的签名、
    内置默认与注册表装配。
  - `model-mode-contract.ts`（224 行）：入口 —— 原样转出前两份，再留「契约 → 展示清单」
    （`ContractEntryDisplay` / `contractControlFor` / `modeContractEntries`）与「契约 → 适配器
    默认行」（`adapterInputsFromContract` / `expandContractInputs`）两组派生。

  依赖方向单一：入口 → 契约形状 → 输入口；契约形状只在需要 `ModeContract` 时才引用输入口。

## Fixed

- **一条挂账归零**：`max-lines` 1 份（拆后三份都 ≤400 行）。判据文案未改：拆件只搬位置，
  注释与结论口径逐字保留。
