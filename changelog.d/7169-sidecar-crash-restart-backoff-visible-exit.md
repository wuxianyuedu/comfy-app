## Fixed

- 桌面壳（standalone 分发形态）内嵌 sidecar 运行期崩溃后不再静默：首次启动挺过 grace 后挂上监督线程，退出即按指数退避（1/2/4/8 秒，最多 4 次）换空闲端口重拉，健康存活 60 秒才清零失败计数；重试耗尽后写出含尝试次数与排障入口的 `run/app-service-exit.json`、写启动页失败态，并向主窗推 `shell:sidecar-restart-exhausted` 事件，消息中心显示「应用服务已断开（自动重启失败）」。启动期三连早退也改为可见失败态；关窗先置位退出标记，不误触重拉。结论与边界见 `docs/standards/launch-and-build.md` §4.5.6。
