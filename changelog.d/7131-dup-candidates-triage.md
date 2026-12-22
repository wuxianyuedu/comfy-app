## Changed

- 重复候选清单先排除 shadcn 原件之间的天然相似：`ui/` 新增基元登记（`scripts/gates/.ui-primitive-registry.json`，`shadcn` ⇄ `local` 两列，登记 ⇄ 磁盘双向一致由 `tests/ui-primitive-registry.test.ts` 判），`pnpm code:dup-candidates` 按登记排除原件配对（只在候选面、只在两边都是原件时生效，硬闸一字不动，登记读不到时 fail-open）。候选清单从 63 对降到 45 对，不再被 `dropdown-menu` / `menubar` / `hover-card` / `popover` 那 10 对占位。
- 业务链路的重复逐对裁完并抽共享（规范 §12.12）：脸库删掉自带的 `hooks/use-face-library`、改走 `research` 共用引擎（一对 58% 的重复就此消失）；队列日志弹窗与工作流库日志弹窗共用一个 `logs/TaskLogModalShell`（含 `TaskLogRawCliButton` / `TaskLogErrorBanner` / `TaskLogNameHint`）；`DiagnosticsButton` 与 `SaveExportButton` 共用 `logs/LogExportActionButton`；两份评审 hook 共用 `workshop/hooks/use-review-run`；文件级 diff 两档视图的行着色 / 标记 / hunk 头 / 行内容 / 两档说明共用 `WorkflowFileDiffShared`。
- 不合并的那几对在两处文件头写明理由（`AccessoryLibrary` ⇄ `CostumeLibrary` ⇄ `FaceLibrary` 是同构族的配置表、`MaterialLibraryPanel` ⇄ `ResourceLibrary` 是画布抽屉对整页、`CharacterBulkBar` ⇄ `CharacterPager` 只共用按钮形态、`test-usage` 两条路由只共用 HTTP 响应字段表）。
