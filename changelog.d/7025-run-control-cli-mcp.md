## Added

- `pnpm agent:film` 新增 `--pause / --resume / --approve / --cancel` 四个控制动词（与 `--idea` / `--status` 互斥）与 `--auto-approve`（审批停点自动批准并继续观察）；非 JSON 模式在停点直接打印「下一步该跑的命令」。
- 工坊 MCP 新增 `workshop_run_pause / resume / approve / cancel` 四个控制工具：转移裁决与 tRPC `run.*` 共用同一出处（`runControlDecision`），写回与界面操纵台同一份 `production.run` 列。

## Changed

- `pnpm agent:film` 退出码按终态可区分：`0`=done、`1`=failed、`2`=用法错误、`3`=超时、`10`=awaiting_approval、`11`=paused、`12`=cancelled（原先「等批准 / 暂停」与「成片完成」同退 0，外层脚本会把停在停点的 run 误读成成功）；`--json` 输出始终带 `outcome` 字段。
- `pnpm agent:film` 的进度行补全引擎全部动作名（改剧本 / 评审剧本 / 重出角色卡 / 定妆参考 / 三视图 / 评审镜头 / 逐镜生视频，原先落「空闲」）。
