## Changed

- **全库跑一次 `oxfmt`：412 份文件的既有格式欠账一次性清掉（ISSUE #6706）**，纯排版、无行为
  改动（`+12560 / −17370`）。这一批全落在格式硬闸的判据面**之外** —— `check-format.cjs` 的
  `GLOBS` 只收 `**/*.{ts,tsx,js,jsx,mjs,cjs,mdx}`，而 `pnpm exec oxfmt --check .` 点名的是
  `changelog.d/**`（299）、`docs/**`（59）、`drizzle/**`（23）、`tools/**`（7）、`src-tauri/**`
  与 `src/**` 的 json（8）、`.qoder/**`（5）、html / 各配置（`pnpm-workspace.yaml`、`knip.json`、
  `.oxfmtrc.json`、`.gitleaks.toml`、`.cnb`）与 `AGENTS.md` / `README.md` / `CHANGELOG*`。
- 判据面内**一份都没动**：`git diff --name-only` 里没有任何 `*.{ts,tsx,js,jsx,mjs,cjs,mdx}`，
  所以 `check-format.cjs` 全量档仍是 `命中 0 个（全库）`，`pnpm doc:check` 也照旧一致。
- 单独一笔的理由与声明口径：见 #6706。本地走 `COMFY_FORMAT_MIGRATION=1`（#6703 起的暂存区
  唯一声明入口），提交正文带 `format-migration:` 尾注供平台那一格复核。
