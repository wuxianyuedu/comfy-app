## Changed

- **`no-shadow` 整件清零（66 处 / 25 份）**：测试内重复声明的局部变量 / 类型别名与回调参数按作用域
  改名，`lifecycle.test.ts` 去掉与顶层 import 重复的动态解构；`ship-platform.mjs` 的 `cleanBranch`
  参数别名化且不增行。挂账数据件删除、`ZERO_RULES` 补登该规则。
