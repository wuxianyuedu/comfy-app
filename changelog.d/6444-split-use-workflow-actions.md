## Changed

- **拆文件第五十二刀：`studio/workflow-library/hooks/use-workflow-actions.ts` 653 → 两份**。
  - `use-workflow-online-copy.ts`（264 行）：**在线复制流程** —— `DownloadTarget` /
    `MutateAsyncLike` / `LocalConflict*` / `UseWorkflowActionsArgs` 类型契约、
    `describeDownloadTarget` / `readDownloadDir`，以及 `useOnlineCopyFlow` hook。
  - `use-workflow-actions.ts`（429 行）：`useWorkflowActions` 主体，从在线复制件导入
    `useOnlineCopyFlow` 与所需类型，并按原路径转出在线复制件的公开符号。

  依赖方向单一：主 hook 读在线复制件的 hook 与类型，在线复制件不回头。

## Fixed

- **十四条挂账归零**：`max-lines` 1 份、`curly` 5 处（单行 `if` 体加花括号）、
  `max-nested-callbacks` 1 处（`useOnlineCopyFlow` 搬走后嵌套降一层）、
  `typescript/no-unnecessary-condition` 7 处（`d?.template` 的 `?.`、判别联合的
  `=== true` 与 `d &&` 前缀、`payload === undefined` 与 `tpl.name ?? name` 的死分支、
  `d.broken ?? []`）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
