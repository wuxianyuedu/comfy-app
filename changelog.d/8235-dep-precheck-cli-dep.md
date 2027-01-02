## Fixed

- **依赖预检判据的传递依赖清单漏了 `scripts/lib/cli.mjs`**：`quality-gate.ps1` 的在场清单
  补上该文件，缺件时报 `[DEP-JUDGE]`（判据跑不起来）而不是误报 `[DEP-DRIFT]`。
- 用例：`tests/quality-gate-ps-precheck.test.ts` 覆盖缺失 `cli.mjs` 判 judge-broken。
