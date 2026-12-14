## Changed

- **拆文件第十四刀：`comfyui/executor-finalize.ts` 815 → 四份**。
  - `executor-finalize-deps.ts`（120 行）：依赖注入接缝 + 三个 lazy 解析。
  - `executor-finalize-manifest.ts`（213 行）：归档件落盘（manifest / workflow.json）。
  - `executor-finalize-complete.ts`（447 行）：`completeInner` + `fetchArtifactBytes`。
  - `executor-finalize-failure.ts`（147 行）：`fail` / `finalizeFailure`。
  - `executor-finalize.ts`（73 行）：`complete` + 公开面转出。

## Fixed

- `no-unnecessary-condition` **10 处归零**：DB 模板行可选字段、history 回执的
  `subfolder`/`type`、`getWorkflowType` 查不到 —— 四类都保留守卫 + 行内理由；产物字节读取
  收成 `fetchArtifactBytes` 一处口径。
- `no-underscore-dangle` 1 处（`_runtimeLoggerCache` 改名）。
- `max-lines` 1 条随拆分消失。
- 拆开后的 `completeInner → finalizeFailure` 与主文件 `→ completeInner` 会成环：把
  `fail` / `finalizeFailure` 单独成件，两边都指向它。
