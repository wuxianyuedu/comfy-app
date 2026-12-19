## Changed

- **`typescript/no-non-null-assertion` 整件清零**：测试类文件按既有非空断言硬闸口径作为文件类例外；
  非测试源码 4 份 / 6 处改为显式判空 / 兜底或保留 drizzle `or()` 的行内理由。挂账数据件删除、
  `ZERO_RULES` 补登，`fullRulesetScopeExclusions` 与零规则闸共用同一份文件类例外。
