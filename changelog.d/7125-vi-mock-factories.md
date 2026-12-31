## Changed

- 将测试里逐字相同、出现在 3 个以上文件的 `vi.mock` 工厂体（78 组）收敛到 `tests/helpers/vi-mock-factories.ts`：各测试文件只保留 `vi.mock` 声明与共享工厂调用，不再各自复制工厂实现。
