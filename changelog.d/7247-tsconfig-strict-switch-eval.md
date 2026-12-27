## Changed

- 完成 `tsconfig.json` 两条关闭严格开关的专项评估并写回 `docs/standards/05-类型安全.md` §5.0：`exactOptionalPropertyTypes` 当前实测 1094 条诊断、546 个文件，收益真实但按目录分批迁移，暂不打开；`noPropertyAccessFromIndexSignature` 7952 条诊断，仅索引访问语法改写且已有 `noUncheckedIndexedAccess` 兜底，明确不打开。
