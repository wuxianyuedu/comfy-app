## Added

- SQLite 驱动层新增 JSON 列读侧校验：`src/lib/sqlite-json-columns.ts` 提供注入点、`src/server/db/json-column-read.ts` 按 `JSON_COLUMN_SCHEMAS` 校验每一行，覆盖全部 `select`（含投影与 join）；失败按数据损坏抛出，错误带列名与行标识，并通过宿主注册的上报口落日志（不吞、不回落默认值）。Next 主库、工坊库与测试内存库各注册一次。
- 新增 `src/lib/core/json-parse.ts`：面向进程输出 / 文件 / 模型回包的统一解析出口（`parseJsonUnknown` / `tryParseJsonUnknown` / `parseJsonText`），错误带来源且不回显内容；模型回包、Comfy Desktop 配置、启动计时/退出记录、壳命令错误、模式 JSON 等来源同批迁入，裸 `JSON.parse` 读数只减不增。
- 保留 `normalizeScriptReviewState` / `parseModesJson` / `parseAdaptersDocJson` / `parseSidebarTabConfig` 四个手写收窄，并在各自注释写明留存理由（非 `mode: "json"` 列、或刻意容错降级）。
- `tests/json-column-registry.test.ts` 补读侧计划、坏形状抛错、上报口三组用例；`repository-production.test.ts` 补「库中坏形状带列名与行标识抛出」的集成用例。
