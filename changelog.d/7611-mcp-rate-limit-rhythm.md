## Fixed

- **`POST /api/mcp` 限流从单一桶「20 次 / 10 秒」改为按请求体分档**：`protocol`（initialize /
  tools/list 等协议方法）/ `read`（只读工具：逐镜取图、轮询任务状态、列清单，与
  `readOnlyHint: true` 精确对账）/ `write`（写与生成类工具及无法解析的请求体）各用一个独立
  滑动窗口；正常 agent 逐镜扇出（50 次 `workshop_get_image`、30+ 镜逐镜提交）不再第 21 次就撞
  429，失控循环仍有上界。
- **限流键不再取客户端可伪造的请求头**：`x-forwarded-for` 首段换桶的绕过失效（直连回退
  `"local"` 的旧口径一并去掉），桶键固定为端点名 + 档位；`rejectOverRateLimit` 全量 REST
  端点同口径，且 429 补上 `Retry-After`。
- **429 回包可续等**：HTTP 429 + `Retry-After`（秒，向上取整）+ JSON-RPC 错误信封
  `{"jsonrpc":"2.0","error":{"code":-32000,"message":…,"data":{"retryAfterSeconds":N}},"id":null}`；
  JSON-RPC 批量（数组）整批只计一次，按批内最高档入桶。
- **判据**：`src/app/api/mcp/rate-limit.test.ts`（逐镜 50 次 `workshop_get_image` 不触发 429、
  换 `x-forwarded-for` 仍 429、读写分桶、批量计一次、429 形状）、`route.test.ts` 的限流命中
  回包、`rest-rate-limit.test.ts` 的同口径断言；只读工具清单改由限流策略模块单一出处并受
  `workshop-mcp-inventory.test.ts` 对账。
