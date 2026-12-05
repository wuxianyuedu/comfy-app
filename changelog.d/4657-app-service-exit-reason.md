## Fixed

- **应用服务退出原因（#4657）**：修复「应用服务已断开却不知道什么原因」。`describeAppServiceExit` 此前落盘的 `record.reason`（编排器 `concludeDownstreamExit`/`describeDownstreamExit`、`runtimeExitRecord`、桌面壳/内嵌 server 写的具体说明）**从不读出**，用户只剩通用话 → 现把它并进 `AppServiceExitNotice.detail`（与 `summarizeAppServiceExit` 去重、空串不追加，`why` 不变），流到状态栏 `DevServerExitItem` 与消息中心断开/恢复消息。补全各种可能的情况：`SIGNAL_HINT` 扩常见 POSIX 信号、`CODE_HINT` 扩常见退出码（1/2/124/126/127/130/134/135/137/139/141/143 + 128+n）、`unknown` 仍诚实「未拿到」、未列到的如实报数字不硬套。同批用例。
