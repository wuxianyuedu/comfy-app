## Fixed

- **API 文档自检 typedoc warning 清零（#7491，GA 每日档「API 文档生成与自检」红）**：
  按规范 §13.5.5.2 第 2 类「被引用但收不进文档的符号」逐个定性，均为被导出函数 /
  常量的签名引用的公开契约面 ⇒ 导出这些类型（并补一句说明其含义的 JSDoc）：
  `ResourcePermissions` 与它引用的 `ActionPermissions`（`src/lib/auth/rbac.ts`）、
  `ConsolePresetBase`（`src/lib/console/console-preset-types.ts`）、
  `AssignmentRow`（`src/server/lib/rbac-enforce.ts`）、
  `ShotVideoStatus`（`src/server/workshop-media/shot-media-status.server.ts`）、
  `DispatchRepoLike`（`src/lib/comfyui/executor-dispatch-farm.ts`）、
  `JsonColumnViolationReporter`（`src/server/db/json-column-read.ts`）、
  `WorkflowRowLike`（`src/server/film/film-lip-sync.ts`）、
  `AuditExecutor`（`src/server/lib/audit-core.ts`）、
  `Snapshot`（`src/server/lib/trpc-audit.ts`）、
  `ContinuityShot`（`src/lib/workshop/segments.ts`）、
  `ReviewRunCaller`（`src/server/api/routers/review-package-import.ts`）。
  同批从 `typedoc.json` 的 `intentionallyNotExported` 移除已不再存在的
  `WorkshopOrchestrator`（它导致「标记为刻意不导出但未引用」的第 12 条 warning）。
  本地 `node scripts/gates/check-docs-api.cjs` 由 `Found 0 errors and 12 warnings`（红）
  转为 `[ok]`（0 errors / 0 warnings）。
