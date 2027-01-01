## Security

- **本地 API 加入口 Host 白名单，堵住 DNS 重绑定绕过同源闸读写与删除数据**：入口层（`src/proxy.ts`）
  对每个请求校验 `Host` 必须是回环（`127.0.0.1` / `localhost` / `::1`）或 `COMFYAPP_ALLOWED_HOSTS`
  显式列出的监听地址，否则 403 且路由处理器不执行；判据唯一出处 `src/lib/network/request-host-allowlist.ts`。
  同源闸不再拿请求自带的 `Host` 推导「自己的源」，而是与白名单 + `Host` 的端口对齐 —— 攻击页面
  （`Origin` 与 `Host` 同为 `attacker.example:<port>`）不再被判成同源；本机另一端口的来源同样 403。
- **tRPC 的 GET/HEAD 查询纳入同一道 Host 校验**（不再因方法只读就跳过）：重绑定页面正是靠查询读走
  项目、任务与产物路径。写端点与 `/api/mcp` 在非回环 `Host` 下一律 403（那台机器上没有任何鉴权），
  不再只靠启动时的一句警告文案。
- **`src/proxy.ts` 的 `matcher` 补上带点路径的显式条目**（`/api/:path*`、`/share/:path*`）：原来那条
  通配把带 `.` 的路径整个排除，而入口 Host 闸就在 `proxy()` 里 —— tRPC 过程名（`<ns>.<proc>`）、
  带扩展名的产物与 `<payload>.<sig>` 形状的分享令牌此前一次都不会走到那道闸。
- **显式非回环监听（`-H <具体主机/IP>`）的 host 由启动链写进 `COMFYAPP_ALLOWED_HOSTS`**
  （`scripts/dev.mjs` / `scripts/start.mjs` 的 `allowedHostsEnvValue`），否则「自己指定的监听地址」
  会被自家入口闸挡住；通配地址（`0.0.0.0` / `::`）不是可判等的 Host 名，风险提示里说清要自己列。
  `next.config.js` 的 `allowedDevOrigins` 只是 dev 期资源告警面，不是安全判据。
- 用例：`src/server/lib/same-origin.test.ts`（重绑定形状 403 / 异端口 403 / 白名单放行）、
  `src/proxy.test.ts`（Host 闸 + matcher 覆盖带点路径）、`src/lib/network/request-host-allowlist.test.ts`
  与 `tests/mcp-http-entry-loopback.test.ts`（启动链透传白名单）。
