## Fixed

- 工坊 MCP 三族工具（会话 / 媒体 / codefilm）失败统一走错误出口：文本块为 JSON `{ code, error, ...原字段 }` 并置 `isError: true`，`error` 沿 `cause` 取最底层原因、抹掉 Drizzle `Failed query:` / SQL 与 `params:` 绑定参数，同时落 `logger.error`。
- 补稳定错误码（`DB_SCHEMA_STALE` / `DB_QUERY_FAILED` / `LLM_NOT_CONFIGURED` / `NOT_FOUND` / `VALIDATION` / `EXECUTOR_UNAVAILABLE` / `CONFLICT` / `EXECUTION_FAILED`），SDK 入参校验失败也走同一 JSON 信封。
- 批量媒体失败逐项保留执行器原始错误文本，取消失败回传底层原因，会话不存在的媒体失败载荷带 `error`，任务失败不再当成功载荷返回。
