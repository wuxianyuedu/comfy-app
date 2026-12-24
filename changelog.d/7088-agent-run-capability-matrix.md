## Changed

- **FR-AG-05 三入口能力矩阵转正（#7088）**：
  - `docs/product/feature-specs.md` 的 FR-AG-05 新增机器可读的「三入口能力矩阵」：逐行对照 `run.ts` procedure、CLI 动词与 MCP 工具（状态 / 启动 / 暂停 / 继续 / 批准 / 取消 / 剧本与镜头评审 / 改写 / 角色评审 / 抽卡优选 / 重出单镜），目录状态维持「已上线」并在 `feature-catalog.md` 指向矩阵。
  - 新增 `tests/fr-ag-05-capability-matrix.test.ts`：解析 FR-AG-05 表格，逐行核对 `run.ts` 的 procedure 定义、CLI 参数解析 / 调用构造、MCP 工具注册表及 `workshop.*` 薄执行器，防止三入口能力再次漂移。
