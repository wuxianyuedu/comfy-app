## Fixed

- `pnpm doc:check` 补上「文档里的代码落点还在树上吗」这一族（`checkDocStalePaths`）：`SCOPED_DOCS`
  里被反引号点名的仓库路径，分档为「确定过期候选」即红并点出文件与行号。判据面与只读巡检
  `pnpm doc:stale-scan` 共用 `scripts/docs/doc-stale-scan-rows.mjs` 的 `scanDocRows`（分档口径
  只一份），存量已清零 ⇒ 无基线、命中即红；`symbol` / `anchor` / `count` 三档仍只出候选。
  `DOC_GATE_PROBE_SPARSE` 同步改为整目录检出 `src` 与 `changelog.d`（只物化点名文件会把
  文档里正当的落点读成「查不到」）。
