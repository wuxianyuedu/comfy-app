## Changed

- **打开 Next 16.5 的升级提醒（`experimental.agentUpgrade: 'security'`，ISSUE #6247）**：
  `next dev` 启动时向 registry 查安全公告，命中当前版本才拦下 dev 并给代理一段升级指令
  （错误正文带 `next upgrade --agent=security`）；CI / 生产启动不查（`router-server` 里
  `isCI` 直接跳过），不拖构建。要静音改回 `false` 即可。
- `AGENTS.md` 随之多出 Next 维护的 `nextjs-agent-upgrade` 托管块（成对 marker、可整块删除）；
  `agentRules: false` 保持不变（那一块「This is NOT the Next.js you know」仍关闭）。
- 回归判据 `tests/next-config-agent-files.test.ts`：`agentRules` 为 `false`、`agentUpgrade`
  属于允许档、`AGENTS.md` 里只允许 `nextjs-agent-upgrade` 一块且 marker 成对。
