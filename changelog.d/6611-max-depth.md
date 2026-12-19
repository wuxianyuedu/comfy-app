## Changed

- **`max-depth` 整件清零（81 处 / 25 份，阈值 `max: 4`）**：25 份挂账里 5~7 层嵌套逐份降到 4 层内 ——
  门禁脚本抽逐条/逐片段扫描 helper、流式读写抽 `readBodyBuffer` / `writeStreamCapped`、
  PR 冲突诊断抽 `diagnosePrConflict`，其余嵌套 if 压成早退 / 三元 / 条件表达式。
  挂账数据件删除、`LEDGERED_RULES` 11 → 10、`ZERO_RULES` 补登该规则。
