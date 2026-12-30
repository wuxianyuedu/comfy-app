## Added

- **脚本公共运行时（#7918）**：`scripts/lib/` 新增 8 个模块 —— `cli.mjs`（参数解析 / `--help` / 三态退出码 `0` 通过、`1` 失败、`2` 没跑成）、`git.mjs`（仓库根 / 批量 git）、`proc.mjs`（子进程 / 超时 / 整树回收）、`gate.mjs`（统一三态判决与 `--json` 机读 `{ ok, code, problems, details }`）、`fs.mjs`、`json.mjs`、`platform.mjs`、`retry.mjs`，导出契约以 JSDoc 固定。
- **12 个样板脚本迁移**：`quality-gate`、`shell-gate`、`rust-coverage`、`check-deps-freshness`、`check-issue-refs`、`check-oxlint-zero-rules`、`ci-heavy-gates`、`ci-affected-tests`、`ci-env-probe`、`full-suite-run`、`verify-changed`、`ship` 改为调用公共运行时，行为与导出签名不变。
- **防回退守护**：`tests/scripts-lib-runtime.test.ts` 锁定公共层契约，并拦截样板脚本回写仓库根字面量、主入口守卫、直连 launcher-core 的 `runGateStep`。
- **迁移读数**：`scripts/lib/runtime-migration-metrics.json` 记录迁移前后脚本总行数与重复 helper 数，守护测试要求 `totalLines`、`repoRootLiteral`、`mainGuardLiteral`、`runGateStepShellImport` 持续下降。

## Changed

- `verify:changed --json` 在保留原有 `via` / `files` / `workers` / `steps` / `code` 字段的基础上补充 `ok` / `problems` / `details`，与其他判据的输出协议一致。
