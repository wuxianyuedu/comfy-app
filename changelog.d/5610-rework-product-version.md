## Added

- `GenerateClipResult`（`ok/newTaskId/outputUrl`）：`VideoStudio.generateClip` 返回产物；`runLocalTask`/`pollApiVideo` 回传真实 `outputUrl` + `newTaskId`（本地 `clipTaskId` / 远端 `remoteTaskId`），失败 `ok=false`；不删原任务/原产物。
- `reworkOneImpl`：先 `recordReworkVersion(plan)`（返修请求版本，父=原版本）→ `generate` → `ok` 时 `recordVersion` **返修产物版本**（`clipUrl=outputUrl` + `taskId/clipTaskId` + `overrides` + `region`，父=返修请求版本）；不覆盖原产物、不抹历史（#5610）。
