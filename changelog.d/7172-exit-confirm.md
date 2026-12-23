## Fixed

- **有任务在运行或排队时，退出前会先二次确认（ISSUE #7172）**：此前关主窗即退、托盘「退出」直接 `exit(0)`，有任务在跑也不问。
  - 主窗关闭（未开 `closeKeepTray`）与托盘「退出」共用同一条判据 `intercept_exit_for_running_tasks`：在跑任务数 > 0 时拦下退出，并向主窗发 `shell:exit-confirm-requested`，前端弹确认框（「继续运行」默认聚焦 /「仍然退出」）。
  - 在跑任务数由前端按 `/api/comfy/queue` 快照上报（`running` 记 1 + `queued` + `comfy.pending`）；没任务 / 从未上报时保持原语义（关窗即退、托盘退出直接退），零打扰。
  - 确认框要求前端先 `ack_exit_confirm` 回声；2 秒内没有回声（页面挂了）壳自动放行退出，页面异常不会把关窗变成关不掉。
  - 弹框期间任务跑完（在跑数归零）自动收起并撤回挂起。口径见 `docs/standards/launch-and-build.md` §1.9。
