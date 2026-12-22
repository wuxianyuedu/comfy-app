## Fixed

- HTTP MCP 独立进程端口改走 `scripts/app-port.mjs` 的路径派生契约（`MCP_HTTP_PORT_BASE` 起、与 dev 端口族分离），不再写死独立默认端口。
- stdio / HTTP MCP 入口启动即把 cwd 校准到入口所属检出根并念出应用根、数据根与端口来源；工坊配置与产物统一经 `COMFY_APP_DATA_DIR` / `<应用根>/data` 解析，多检出并行各归各的。
