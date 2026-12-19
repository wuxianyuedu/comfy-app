## Fixed

代码成片逐镜渲染：应用重启 / 崩溃后遗留的 PENDING/RUNNING 行不再永久阻塞同镜重渲 —— 运行器记录本进程入队集合，`startShotRender` 命中不属于本进程的活动行时用 `finishIfRunning` 标 `FAILED`（「渲染进程已重启，上一次渲染中断；请重新触发」）后正常建新行；本进程在排/在跑的行仍 CONFLICT 拒绝。补对应用例。
