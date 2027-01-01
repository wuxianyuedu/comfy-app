## Security

- 控制台准入改以**监听地址**为第一道判据（`consoleListenGate`）：启动链路（`dev.mjs` /
  `start.mjs` / 桌包装配）把实际 `-H` 值经 `COMFYAPP_LISTEN_HOST` 交给 Next，非回环监听
  或读不到该值 ⇒ 整条 `/api/console/run` 403 并念出当前监听地址与恢复办法。此前只有
  `Host` / `Origin` 请求头判据，而那是客户端自报的：局域网内任何客户端带
  `Host: 127.0.0.1:<port>` 且不带 `Origin` 即可穿过第一道闸执行任意本机命令。
- 请求头回环判据保留并收窄定位（只挡浏览器那一族：跨站脚本与 DNS rebinding），
  `console-guard.ts` 文件头原「已知边界（别当成漏洞）」（其自称能挡「从别的机器直接用
  IP 访问」）已改写；`docs/guide-console.md` 与产品需求 FR-CS-03 同批更新为四道闸。
