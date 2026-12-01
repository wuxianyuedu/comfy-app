## Added

- `reworkFailedOnlyImpl`（仅重跑失败镜）：`generateClip` 返回 `GenerateClipResult` 后，逐镜 `recordVersion` **返修产物版本**（`clipUrl=outputUrl` + `taskId/clipTaskId` + 父=返修请求版本）；与 `reworkOneImpl` 同口径；不覆盖原产物、不抹历史（#5618，#5506 续）。
