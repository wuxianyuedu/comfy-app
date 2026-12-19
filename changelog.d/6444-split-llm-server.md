## Changed

- **拆文件第五十一刀：`lib/llm/server.ts` 655 → 三份**（纯函数模块，按职责切）。
  - `server-config.ts`（367 行）：**配置与连接层** —— 类型守卫、环境默认值、远端条目解析、
    `resolveRemoteModelConnection` / `getLLMConfig` / `getConfigForClient` /
    `getVisionLLMConfig`、`maskRemoteEntryForClient` / `describeFetchFailure`、
    `formatOf` / `composeUpstreamSignal` 与超时常量。
  - `server-calls.ts`（315 行）：**调用层** —— `completeLLM` / `streamLLM` /
    `completeLLMStructured` / `completeLLMTools`、`ChatCallOptions` /
    `CompleteToolsResult`、`assertModelConfigured` 与错误常量。
  - `server.ts`（4 行）：入口，两份原样再导出。

  依赖方向单一：调用层读配置层的 `getLLMConfig` / `describeFetchFailure`，配置层不回头。

## Fixed

- **十条挂账归零**：`max-lines` 1 份、`max-depth` 1 处（SSE 行解析的 try 块抽成
  `feedSseToken`，降一层嵌套）、`typescript/no-unnecessary-condition` 8 处
  （必填 `number` 字段的 `!== null && !== undefined` 守卫、`JSON.stringify(cause) ?? ""`
  的死兜底、`reader.cancel?.()` 的方法调用、`e !== null` 在已收窄类型上的多余判断）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
