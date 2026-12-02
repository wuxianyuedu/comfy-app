## Fixed

- **`pnpm format:check` / `pnpm check:all` 的 `--changed` 档现在看得到本地未提交改动**
  （#5628）：改动面 = 已提交区间 ∪ 暂存 / 未暂存 / 未跟踪。旧口径只读
  `<基线>...HEAD`，于是「改完还没 `git add`」时报告「0 个改动文件」并跳过，
  本机以为干净、提交时被 D0 拦下。平台 PR 格的工作区是干净的，这一并集读到空集，
  判决面与从前逐字相同；输出里会念「其中 N 个来自暂存 / 未暂存 / 未跟踪」。
- `changed-scope.mjs` 的 `resolveChangedFiles()` 新增 `includeWorkingTree` 选项
  （默认关闭，只有 `check-format --changed` 打开）；读不到本地改动面时 fail-closed
  （退 2），不把「读不到」当成「没有未提交改动」。
- 补用例：未跟踪脏文件 / 已暂存脏文件 / 已跟踪文件的未暂存改动三条都阻断，
  本地改动全干净时判过（`tests/check-format.test.ts`）。
- 同步规范 §13.5.1 的改动面口径。
