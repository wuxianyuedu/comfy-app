## Changed

- **写清官方 `comfy-mcp` 与工坊 MCP 的边界，并让外部任务在应用里可见（#7080）**：
  - `.mcp.json` 的 `comfy-mcp` 描述与三份文档（`docs/guide-non-developer.md` 新增第 11 节、`docs/standards/launch-and-build.md`、`docs/guides/doctor.md`）写明：做片走 `comfy-workshop` / `comfy film` CLI，官方 `comfy-mcp` 只用于选模型、读模板、调试单个工作流；直接 `run_workflow` 会绕开任务系统（无任务行 / 历史 / 花费统计，且抢同一张显卡）。
  - 应用侧执行器入队前读一次 ComfyUI `/queue`，对照本应用未收口任务的 `promptId` 挑出外部 prompt：发现时在任务日志与应用日志提示「ComfyUI 里有外部任务」，**只提示、不驱逐、不阻断入队**。
  - `/api/comfy/queue` 增加 `external` 计数：状态栏队列提示与「执行总控」浮窗同步显示外部任务数（`ComfyUI 里有外部任务`），不把外部任务误报成应用自己的执行。
  - 新增 `external-queue` 纯函数（`/queue` 解析抽到无 Node 依赖的 `queue-summary.ts`）与仓储 `listActivePromptIds()`；单测覆盖外部任务识别、提示文案、执行器提示 / 不阻断、状态栏与浮窗展示。
