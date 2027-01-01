## Added

- **补登记 `doc-lines.mjs` 进平台重档期望表**：`.githooks/pre-commit` 的
  `node scripts/docs/doc-lines.mjs --check --staged` 已在 D0 跑，但
  `tests/heavy-gates-staged-face-registry.test.ts` 的 `EXPECTED` 期望表里没这一行 ⇒
  这条契约用例在 `origin/master` 上恒红（`base-check` 复算 `baseline-red`）。
  补 `["scripts/docs/doc-lines.mjs", { args: ["--check"], face: "full-tree" }]`：
  剥掉 `--staged` 之后是 `--check`（面 = 基线改动面），平台侧真判。
