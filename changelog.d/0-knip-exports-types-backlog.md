## Changed

- **knip 只读盘点扩到五维度，并清理第一批死类型（#7877 阶段一）**：`pnpm deps:unused` 的 `--include` 从 `files,dependencies,unlisted` 扩为 `files,dependencies,unlisted,exports,types`（仍只读、`--no-exit-code`、不自动删除），`knip.json` 加 `ignoreExportsUsedInFile: true` 与本仓「同文件自用不算死导出」口径对齐，存量从 1024 条收敛到 353 条（157 文件）。同步更新 `tests/deps-unused.test.ts`、按需档/执行者台账、`quality-gate` 两侧与规范 §12.16 / launch-and-build。
- **第一批清理 20 个孤立死类型 + 2 个悬空常量**：逐个经 knip + 全仓词频交叉核验（`≤1` 次）后删除，覆盖 `src/lib` 下 codefilm / llm / workshop / comfyui / media / keyboard 等模块；`ReviewScoreAnchor` / `ReviewRubricDimension` 因是内部 schema 在 typedoc 文档链的唯一引用出口而保留。typedoc 0 warning、tsc / lint / `check-dead-exports` 全绿。
- 后续按「逐个清理存量 → 归零后把 `check-dead-exports.cjs` 收编到 knip、不再自研重复判据」推进，见 #7877。
