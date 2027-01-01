## Fixed

- `tests/ast-gates-aggregate.test.ts`：`probeRepo()` / `runInScratchGit()` 创建的临时仓库用后即清理（`rmSync`），避免用例在 `%TEMP%` 下残留 `ast-gates-probe-*` / `ast-gates-scratch-*` 目录。
