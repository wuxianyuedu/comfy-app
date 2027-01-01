## Security

- **本地 API 加入口 Host 白名单，堵住 DNS 重绑定绕过同源闸读写与删除数据**：入口层（`src/proxy.ts`）对每个
  请求校验 `Host` 必须是回环（`127.0.0.1` / `localhost` / `::1`）或 `COMFYAPP_ALLOWED_HOSTS` 显式列出的
  监听地址，否则 403 且路由处理器不执行；判据唯一出处 `src/lib/network/request-host-allowlist.ts`。
  同源闸不再拿请求自带的 `Host` 推导「自己的源」，而是与白名单 + `Host` 的端口对齐 —— 攻击页面
  （`Origin` 与 `Host` 同为 `attacker.example:<port>`）不再被判成同源，本机另一端口的来源同样 403；
  非回环 `Host` 的写端点与 `/api/mcp` 一律 403（那台机器上没有任何鉴权），不再只靠启动时的告警文案。
- **tRPC 的 GET/HEAD 查询纳入同一道 Host 校验**（不再因方法只读就跳过）：重绑定页面正是靠查询读走项目、
  任务与产物路径。与重副作用 GET 那把闸同一口径（缺 `Host` 时按 `request.url` 的主机判），不新造第二套。
- **显式非回环监听（`-H <具体主机/IP>`）的 host 由启动链写进 `COMFYAPP_ALLOWED_HOSTS`**
  （`scripts/dev.mjs` / `scripts/start.mjs` 的 `allowedHostsEnvValue`），否则「自己指定的监听地址」会被自家
  入口闸挡住；通配地址（`0.0.0.0` / `::`）不是可判等的 Host 名，风险提示里说清要自己列。
  `next.config.js` 的 `allowedDevOrigins` 只是 dev 期资源告警面，不是安全判据。
- 用例：`src/server/lib/same-origin.test.ts`（重绑定形状 403 / 异端口 403 / 白名单放行 / 缺 Host 回落）、
  `src/proxy.test.ts`（入口 Host 闸）、`src/lib/network/request-host-allowlist.test.ts`、
  `src/app/api/trpc/[trpc]/route.test.ts`（GET 也过闸）与 `tests/mcp-http-entry-loopback.test.ts`（启动链透传白名单）。
