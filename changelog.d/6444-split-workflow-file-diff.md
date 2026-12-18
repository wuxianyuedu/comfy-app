## Changed

- **拆文件第四十八刀：`workflow/workflow-file-diff.ts` 671 → 三份**（纯函数模块，按职责切）。
  - `workflow-file-diff-scan.ts`（229 行）：**扫描层** —— 类型契约（`WorkflowFileDiffLine` /
    `WorkflowFileDiffNodeRef` / `WorkflowFileDiffHunk` / `WorkflowFileSplitRow` /
    `WorkflowFileDiff`）、JSON 助手（`prettyJson` / `countLines` / `nodeIdOf` / `nodeRefOf`）、
    行号扫描（`lineStartsOf` / `lineAt` / `nodeSpansOf` / `sectionSpansOf`）。
  - `workflow-file-diff-hunks.ts`（226 行）：**diff 层** —— `hunkOwners` / `diffWorkflowFiles` /
    `splitWorkflowFileHunks`。
  - `workflow-file-diff.ts`（281 行）：**视图层** —— 两档视图的配对 / 合并 / 折叠 / 单栏组合，
    并按原路径转出扫描层与 diff 层的公开符号。

  依赖方向单一：扫描层 ← diff 层 ← 视图层，无环。

## Fixed

- **四条挂账归零**：`max-lines` 1 份、`max-depth` 2 处（`nodeSpansOf` 里「解析节点 JSON +
  压入 span」的多层嵌套抽成 `pushNodeSpan` 辅助函数）、`typescript/no-unnecessary-condition`
  1 处（`prettyJson` 的 `JSON.stringify(...) ?? ""` —— stringify 恒返回 string，兜底是死的）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
`~/lib/workflow/workflow-file-diff` 的导入面零改动（扫描层与 diff 层的公开符号都从入口转出）。
