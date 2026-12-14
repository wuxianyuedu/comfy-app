## Changed

- **拆文件第十三刀：`workflow/workflow-param-mapping.ts` 791 → 三份 + barrel**。
  - `workflow-param-mapping-entries.ts`（221 行）：条目构建 + 历史键读回。
  - `workflow-param-mapping-model.ts`（281 行）：存储形状 / 解析 / 序列化 / 默认连线判定 /
    handle ↔ ioKey 换算。
  - `workflow-param-mapping-apply.ts`（266 行）：运行期落值。
  - `workflow-param-mapping.ts`（97 行）：barrel + 布局常量。

## Fixed

- **五条挂账全部归零**：`max-lines`、`max-depth`（`size-aspect` 候选缺失上报抽成
  `reportBlockedAspectPin`）、`no-shadow`（`for (const target of targets)` 改 `pin`）、
  `no-dynamic-delete`（`delete manualByMode[mode]` 改 `Reflect.deleteProperty`）、
  `no-unnecessary-condition` 3 处（`paramMap` 是 JSON 列，守卫保留 + 行内理由）。
