## Fixed

- 成功收口在「产物已下载落盘、终态还没写进库」的窗口里被取消 / 被对侧收口时，刚下载的文件不再留在盘上：`claimFinalize` 未抢到、`writeTerminal` 未写成、下载半途抛错三条分支都清掉本次 `saved` 文件，目录空了连目录一起摘（`executor-finalize-complete` 的 `discardSavedArtifacts`）。
- `task.delete` 在任务没有 `TaskImage` 行（上述窗口留下的孤儿）时，按 `taskId` 在产物根三级布局里反查目录并清理（`output-paths` 的 `taskOutputDirsByTaskId`，越界形状返回空清单）。
- 任务产物媒体类型段清单收成唯一一份（`output-layout` 的 `TASK_MEDIA_TYPES`），`output-access` 不再另抄一遍字面量。
