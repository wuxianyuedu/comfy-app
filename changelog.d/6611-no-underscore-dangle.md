## Changed

- **`no-underscore-dangle` 整件清零（136 处 / 51 份）**：内部 `globalThis` 单例槽、模块变量、
  测试专用导出与哨兵字段去掉前后下划线并同步全部消费点；`_meta`、`_def` 等外部 wire 键改用
  常量键 / 字符串下标访问（不改上游字段形状）。挂账数据件删除、`ZERO_RULES` 补登该规则。
