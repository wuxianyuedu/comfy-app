## Changed

- **`react/function-component-definition` 整件清零（593 份 / 1041 处）**：组件声明统一改为箭头函数；
  箭头不提升带来的前向引用按依赖顺序重排（74 次移动），`memo` / `forwardRef` 内命名函数表达式与
  返回的匿名组件补 39 处 `displayName`。两份挂账数据件删除、`LEDGERED_RULES` 6 → 5、`ZERO_RULES`
  补登该规则。
