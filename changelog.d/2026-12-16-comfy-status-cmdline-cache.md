## Fixed

- **`comfyStatus` 不再每拍重付进程表 CIM（稳定运行期 3–8s → ~0.2s）**：设置页状态查询在 ComfyUI 已应答时走端口快路径，但随后为取「当前实例由什么命令启动」这行**纯展示、不参与判据**的字段，每 10s TTL 重算都会起一次 `Get-CimInstance Win32_Process`；本机该 CIM 查询固定 ~3s（是 WMI provider 开销，不是 PowerShell 进程启动，实测会话内直接查单 PID 也要 ~3.2s），把 `setting.comfyStatus` 拖到 3–8s，用户误读成「应用服务断开」。现在：
  - `proc-detect.commandLinesCached` 按 PID 缓存命令行（正 5min / 负 60s，挂 `globalThis` 抗 dev 热重载），同 PID 命中不再付 CIM，重算只剩 `netstat`(~0.2s)；探测起来不写缓存、不把「没量到」冒充「读不到」。
  - `findCommandLineForPortOnly` 去掉「端口分支没拿到命令行」时回落到并发全表枚举那条最坏 3–8s 的路径：端口上已应答即认定在跑，命令行取不到留 `null`（界面显示「未知」，不编造、不影响存活结论）。
