## Fixed

- `workshop_run_to_next_stop` 在当前 run 仍为 `running` 时复用现有 run 并继续等待，不再重复调用 `startRun` 导致 `runId`、审批停点、镜头裁决（`clipDecisions`）、草稿 / 合成批准与视频重试账被清空。
- pending 回包 note 改为指引使用 `workshop_get_run_status(wait=true, waitSeconds≤60)` 续等；同步工具描述、`SERVER_INSTRUCTIONS`、`docs/workshop-mcp.md` 与 `FR-AG-04` 验收。
