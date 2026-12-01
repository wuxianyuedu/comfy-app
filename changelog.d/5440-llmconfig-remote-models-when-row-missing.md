## Fixed

- **`llmConfig` 行缺席或 id 写偏时，「模型适配」页不再整页空态（#5440）**：
  `getConfigForClient()` 里「远端表条目下发给客户端」那一段此前整段包在 `if (row)` 内，
  而 `findSingleton()` 按字面量 `id = "singleton"` 取行 —— 历史 / 手写 / 迁移写出别的 id 时
  取不到行，`configGet.extraModels` 恒为 `[]` 且一声不响，视图据此派生的候选清单整页空态，
  而同一时刻 `workshopAdaptersSummary` / `providersGet` / `remoteModel` 表全绿。
  远端候选住在 `remoteModel` 表里，与那张单例行无关：现在两条来源各自独立读取，
  一行配置行的 id 不再顺手把另一张表的数据吞掉。配置行缺席时，回环折回判定退化为
  「无全局 baseUrl」（仅带密钥的条目不折回，语义不变）。
