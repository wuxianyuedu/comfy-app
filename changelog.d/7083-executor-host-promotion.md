## Changed

- 桌包默认执行形态切为 host（`COMFY_EXECUTOR` 未设即 host），显式 `COMFY_EXECUTOR=inline`（或空串）回退；dev 入口保持默认 inline，显式 `COMFY_EXECUTOR=host` 开启。
- 执行器宿主新增独立监督者：宿主异常退出即按退避重启并写重启读数，新宿主启动后 host 片回收器取消 60s 年龄门槛，按 `promptId` 向 ComfyUI 接管在飞任务（成功恢复产物、失败落终态、仍在跑则逐拍复核），不再停在半路。

## Added

- `pnpm check:executor-host-stability` 宿主稳定性出勤读数：按 `check:daily-attendance` 的三态形状读取最近 N 天（默认 3 天）的运行时宿主启动与 host 片任务收口，退码 0 出勤 / 1 缺勤 / 2 未校验。
