## Changed

- **React Compiler 评估后不启用（#6333）**：GA oneshot build（同一 workflow、同一 runner）实测生产构建 step **35s → 49s（+14s，+40%）**、job **63s → 85s**；PR CI 通过、全量单测与 e2e 的失败在启用前后同形（基线本身红，没有新增回归信号），但没有可用的运行时收益读数。按本单验收「无明确收益即回退」，移除 `babel-plugin-react-compiler`、`reactCompiler` 保持关闭；等有运行时基准再重开评估。读数与逐条对照见 ISSUE #6333。
