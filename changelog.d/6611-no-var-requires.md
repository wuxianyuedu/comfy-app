## Changed

- **`typescript/no-var-requires` 整件清零**：CommonJS `.cjs` 文件作为文件类例外；7 份测试里的 10 处
  CJS 判据加载沿用 `require` 并与 `no-require-imports` 合并台账禁用。挂账数据件删除、`ZERO_RULES` 补登。
