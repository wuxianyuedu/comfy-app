## Fixed

- `pnpm dev` / `pnpm start` 缺省显式向 Next 传 `-H 127.0.0.1`，不再因省略 `-H` 监听所有网卡而把无鉴权 `/api/mcp` 写端点暴露给局域网；监听地址解析、Next 参数构造与非回环告警收口在 `scripts/launcher-core/next-listen-host.mjs`，Node 侧 `LOOPBACK_HOST` 也只保留这一处定义。
- 显式传 `-H/--hostname` 指定非回环地址（例如 `0.0.0.0` 做局域网联调）时，启动日志会打印风险提示，说明 `/api/mcp` 等无鉴权写端点将同网段可达，联调结束应去掉该参数恢复默认回环。
- 更新 `docs/workshop-mcp.md`、`docs/standards/launch-and-build.md` 与产品总览的监听口径；新增用例锁住缺省回环、非回环告警、两个启动脚本无条件传 `-H`，并用真子进程跑裸 `dev.mjs` / `start.mjs` 断言启动回显与风险提示。
