## Added

- 服务端 SQLite 慢查询观测（#5389）：`db` 的查询回调包一层计时 logger，dev 默认开、
  生产默认关（`COMFYAPP_DB_SLOW_QUERY=1` 显式开），阈值默认 100ms
  （`COMFYAPP_DB_SLOW_QUERY_MS` 可改）。超阈值的查询记一条到
  `log/current/perf/db-slow-<时刻>.jsonl`（按次命名、同采集器归档口径），
  只记截断后的 SQL、耗时与调用点，不记绑定参数、不上遥测；写盘失败静默，
  不影响查询。`pnpm perf:report` 新增「慢查询 Top」一节（SQL 截断 + 耗时 +
  调用点，按耗时降序）。阈值解析 / 开关 / SQL 截断 / 调用点归因 /
  proxy 计时包装均为纯函数并有单测。
