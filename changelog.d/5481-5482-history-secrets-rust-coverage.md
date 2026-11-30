## Added

- 新增 **Git 全历史凭据扫描** `scripts/gates/check-secrets-history.mjs`（ISSUE #5481）：
  用 gitleaks 扫全历史，输出只报「提交 · 文件:行 · 规则名」（不回显内容）；配置在
  仓库根 `.gitleaks.toml`（默认规则 + 逐条核实的 false-positive 白名单，首次全历史
  实测 0 命中）。按需档（`pnpm check:all --mode secretsHistory`）。
- 新增 **Rust 覆盖率读数 + 棘轮** `scripts/gates/rust-coverage.mjs`（ISSUE #5482）：
  `cargo llvm-cov --all-targets --locked --json --summary-only`，基线
  `scripts/gates/.rust-coverage-baseline.json`（首次实测 lines 52.16% / functions 53.40%），
  `--update` 只许升。按需档（`pnpm check:all --mode rustCoverage`）。
