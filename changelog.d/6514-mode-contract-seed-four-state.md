## Added

- **模式契约的 seed 口带「控件后行为」四态，并传递到生成下发 `control_after_generate`**
  （ISSUE #6514）：像 ComfyUI 那样，契约里的种子口不再只是一个数字，可配
  固定值 / 递增值 / 递减值 / 随机值（前端 `random` 下发时折算成 ComfyUI 词表的
  `randomize`，其余三个逐字一致）。四态是**模式级默认**：存在契约（`ModeContract.seedMode`）、
  随完整基线 `mode-contract-defaults.json` 入库（默认 `random`）、`modeContractsSave` 的
  zod 入参一并校验、归一化只在契约真有 seed 口且值合法时保留、进「已改」判据。
  契约编辑器在 seed 那一行挂画布同款 `SeedModeButton`（复用现成控件，不另造）。
  工坊 / 测试模型这条本地通道（`buildLibraryWorkflowInput`）在 seed 口连线到节点时补
  一条 `control_after_generate`——工作流 IO 里作者给该 seed 口自己配的 `seedMode` 压过
  契约默认，没连线 / 取不到契约 / 非法值则不发（交回工作流图内自带值，不阻断生成）。
  四态词表（类型 / 合法值 / 校验 / 前端→ComfyUI 折算）收成唯一出处
  `src/lib/workflow/seed-mode.ts`，画布 `seedModeOverrides` 与契约层同用它。
