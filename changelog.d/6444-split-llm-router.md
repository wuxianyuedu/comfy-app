## Changed

- **拆文件第十刀：`server/api/routers/llm.ts` 887 → 一份契约 + 三块过程 + 装配**。
  - `llm-schemas.ts`（254 行）：全部 zod 入参契约 + `providerView` / `modelView` +
    `readProviderState` + 适配器文档的按名互斥。
  - `llm-router-config.ts`（132 行）：`configGet` / `chatTest` / `configSave`。
  - `llm-router-providers.ts`（206 行）：`providersGet` 与 `provider*` / `model*` 共八个过程。
  - `llm-router-workshop.ts`（355 行）：`modeContracts*` 三过程 + `workshopAdapters*` 七个过程。
  - `llm.ts`（19 行）：`createTRPCRouter({ ...config, ...providers, ...workshop })`。

## Fixed

- `no-unnecessary-condition` **3 处归零**：两处 `(input.endpointPath.trim() ?? "")` 改
  `(input.endpointPath ?? "").trim()` —— `trim()` 不会返回 null，真正要防的是入参本身可空；
  一处旧模型行缺 `capabilities` 键的读侧兜底，保留守卫 + 行内理由。
- `max-lines` 1 条随拆分消失。
