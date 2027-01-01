## Security

- **带重副作用的 `GET` 端点收进同一道闸（跨站 + 回环校验 → 限流），并补防复发硬闸**：写端点那两道闸（同源 + 限流）按 HTTP 方法归类，只保护 POST/PUT/DELETE/PATCH —— 而「查询类接口」不等于无副作用：`/api/custom-nodes` 会起 Python 子进程扫 AST、`/api/feedback/publish` 每次 spawn `cnb status` 等最多 30s、`/api/update-check` 扫全仓指纹、`/api/llm/models` 与 `/api/llm/ollama-start` 拿已存的 API Key 对配置的上游发外联。浏览器用 `<img src>` / 导航 / `fetch(..., {mode:"no-cors"})` 打的 `GET` 可以**不带 `Origin`** ⇒ 写端点那套「无 Origin = 本机工具」的判据在这一族端点上恒放行。本批：
  - **新出口 `~/server/lib/read-side-effect-guard`**：`rejectUnguardedSideEffectRead(request, 桶名, 预算)` 复合三道判据 —— `Origin` 在场时须与 `Host` 同源（复用 `rejectCrossOriginWrite`，判据只一处实现）、`Sec-Fetch-Site` 在场时只能是 `same-origin` / `none`（挡没有 Origin 的 `<img>` / 导航那一形）、目标主机必须是回环（挡「能访问到端口的网络环境里直接并发压测」）。任一不过即 403，且发生在起任何子进程 / 发任何外联之前；被闸挡下的请求不占限流桶。
  - **五条重副作用 GET 全部挂闸**：`custom-nodes`（10s / 10 次）、`feedback/publish`（10s / 10 次）、`llm/models`（10s / 10 次）、`llm/ollama-start`（10s / 20 次）、`update-check`（10s / 30 次 —— 前端 30s 一拍的轮询 + 手动「立即检测」）。
  - **触发前去重**：`feedback/publish` 的 cli 探测加 30s 缓存 + 单飞（并发未命中只 spawn 一次）；`llm/models` 的外联探测加 5s 缓存 + 单飞（缓存的是载荷不是 `Response` —— 响应体的流只能读一次）；`custom-nodes` 的 discover 加在飞任务共享（同一父目录的并发请求共享同一次扫描，冷路径不再各起一组 Python）；`update-check` 的指纹扫描加 3s 缓存 + 单飞（`compareGroup` 与 `diffGroup` 共用同一份比对实现）。
  - **防复发硬闸**：新增 `scripts/gates/check-read-side-effect-guard.cjs`（进 pre-commit 的 D0，与写端点那两条同档）：`GET` 路由（含委托的同目录模块）出现起子进程 / 外联 / 全仓扫描 / 探测的调用而未过读端点闸即红。
  - **闸的边界**：`-H 0.0.0.0` 局域网联调下这五个重副作用 `GET` 不再可用（其余接口照旧）—— 子进程 / 全仓扫描 / 带密钥外联不该因为一次临时联调就对同网段开放。
