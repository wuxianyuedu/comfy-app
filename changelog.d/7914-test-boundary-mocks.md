## Changed

- 新增测试业务模块 mock 边界门禁 `check-test-boundary-mocks`（pre-commit D0）：测试只替外部边界，禁止新增业务模块整模块 `vi.mock`，并补充门禁自测与测试规范 / 指南。
- 迁移存量测试：角色详情时间格式化与 Toast 图标改用真实模块，模型可用性与 Markdown 渲染改为可注入加载适配器，以 fake 替代业务模块 mock。
