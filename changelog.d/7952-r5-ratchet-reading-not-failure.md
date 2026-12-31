## Fixed

- **`pnpm ship --gh-logs --brief` 不再把 R5 棘轮读数当成失败点**：`ship-ga-logs-digest.mjs` 的 `GATE_FILE_COUNT` 那一形收得太宽，`check-file-structure.cjs` 的 R5 棘轮读数行（`· <文件>（基线 1307 行 > 推荐 500，本次 1305 行；建议收到 ≤ 1277 行）` —— 只读数、不进退出码，同一跑那一格还是绿的）与真判据红证据行（`· <文件>（3 处）`）形状同构，于是 `--brief` 与 relay 评论的「失败点」条数被一条绿读数撑大（现场：PR #7948 那一跑 `--brief` 报 2 条、同跑 `##[error]` 只有 1 条）。现在按括注里的 `本次` 一词单独排掉读数那一形（判红档写的是 `当前`），`GATE_FILE_COUNT` 整体照旧收真红证据；`tests/ship-ga-logs-digest.test.ts` 补读数行 / 同族真红证据行两面的用例。
