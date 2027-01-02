## Fixed

- 执行宿主异常退出后监督者重启不再遗留旧的 comfy-cli：宿主把在飞子进程的 pid 记进跨进程账本（`log/current/services/executor-host-cli-procs.json`），监督者在重启宿主**之前**照单整树回收（父进程死后那批子进程已被 init 收养，「按旧宿主 pid 收整棵树」抓不到它们），收完才起新宿主，避免同机双跑与旧任务被误判失败
- 宿主收到 SIGTERM/SIGINT 时不再「不 kill 在飞子进程」：主动整树回收自己的 comfy-cli 并发 `interrupt()` 让 ComfyUI 停掉那一轮，`exit(0)` 排在回收之后
