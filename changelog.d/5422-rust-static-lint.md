## Added

- 壳门禁补 Rust 静态面（ISSUE #5422）：`cargo fmt --check` 进 shell-gate 硬闸
  （落地时全量 `cargo fmt` 一次；此前 7 个文件、245 处 diff，从未格式化过）；
  `cargo clippy --all-targets --locked` 进平台档，起步为读数档（23 条警告照打、
  不判红；`-D warnings` 的清零进度见 #5453），本地档默认跳过并念出降档原因。
- 新增 `scripts/gates/shell-gate-rust-lint.mjs`（fmt / clippy 的执行与警告计数）；
  GA `pr-gate.yml` 的 Rust 作业补 `rustup component add clippy rustfmt`。
