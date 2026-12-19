## Changed

- **`unicorn/filename-case` 整件清零（715 份挂账）**：R1 已强制 `src/**/*.tsx` 组件文件 PascalCase，
  与 kebab-case 互斥，规则 `ignore` 追加 `^[A-Z].*\.tsx$`（`.tsx` 命名由 R1 承担）；其余 15 份
  `.ts` / 测试辅助文件改名 kebab-case 并同步 import、mock 与台账路径。挂账数据件（p1 / p2）删除、
  `LEDGERED_RULES` 10 → 7、`ZERO_RULES` 补登三条规则。
