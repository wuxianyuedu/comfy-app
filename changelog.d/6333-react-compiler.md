## Changed

- **启用 React Compiler（#6333）**：`next.config.js` 加顶层 `reactCompiler: true`，devDependencies 加 `babel-plugin-react-compiler@1.0.0`；Next 的 SWC 先筛相关文件，只编译含 JSX / Hook 的组件。契约测试 `tests/next-react-compiler.test.ts` 守住「顶层键 + 依赖在场」；构建耗时 / bundle 预算 / 行为读数在 GA 侧取，结果与取舍见 ISSUE #6333 的交付评论。
