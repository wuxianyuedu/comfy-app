## Added

- `tsconfig.json` 显式表态五个原本沉默的编译器开关：开启 `noImplicitOverride`（补齐 4 处 `override`）与 `noUncheckedSideEffectImports`（0 处存量）；显式关闭 `exactOptionalPropertyTypes`（实测 854 处存量）、`noPropertyAccessFromIndexSignature`（实测 6683 处）、`isolatedDeclarations`（与 `allowJs`/`noEmit` 冲突），并在注释写明理由。
- `docs/standards/05-类型安全.md` 新增 §5.0「编译器开关清单」表（状态 + 理由），由 `tests/tsconfig-switch-doc-parity.test.ts` 与 `tsconfig.json` 全量布尔开关双向对账；`TS 7` 版本的文档漂移改正为 TypeScript 6（`docs/standards/05-类型安全.md`、`docs/standards/README.md`），同一用例对照 `package.json` 锁定别名校验。
