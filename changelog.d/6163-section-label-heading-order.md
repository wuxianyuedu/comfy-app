## Fixed

- `SectionLabel` 不再固定 `h4`：`headingLevel` 可 `h2|h3`，默认 `h2`（屏级 `h1` 之下不跳级）；`ModeContractEditorView`「模式名 统一对外参数」`h4→h2`；`AdapterEditorPanels` 分区 `h4→h2`。修 `heading-order` 4 处（model-adapters / mode-contract / surface:shell / surface:logs）。
- `ModeContractEditorView` 测试 `heading level 4→2`；`pnpm a11y:pages` 1 passed（`heading-order` 不新增；`design:audit:render` 在本仓无该脚本，改用 `pnpm a11y:pages` + `pnpm design:audit`）。
