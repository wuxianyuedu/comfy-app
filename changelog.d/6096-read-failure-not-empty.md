## Fixed

- **9 处「读取失败」被显示成「没有数据」的统一收口**（ISSUE #6096）：
  - **新增基元** `src/components/ui/read-error-state.tsx`：包 `EmptyState` 的
    `variant="error"`，标题 + 原因（`description`）+ 重试动作（`onRetry`），
    `role="alert"`。所有 9 处视图在「无数据 + 有错误」时走这一格。
  - **9 个 hook 统一暴露 `error`（或 `listError` / `statusError` / `usageError`）与
    `retry`**（或复用既有 `refresh` / `refetch`），从对应 query 的 `isError` +
    `errorText(query.error, "…读取失败")` 折算；数据字段仍走 `data ?? []` 兼容旧调用，
    但视图在 `error !== null && 无数据` 时不再进入 empty 分支。
  - **9 处视图分档**：
    1. **产出**（`ProjectOutputs.tsx` + `use-project-outputs.ts`）：网格前判
       `outputsError !== null && outputs.length === 0` ⇒ `<ReadErrorState title="产出读取失败"
       onRetry={refetchOutputs}>`；页头徽标 `{N} 个产出` 在同档换成「读取失败」，
       数字 0 不再被误读成「真实为 0」。
    2. **模型适配**（`ModelAdaptersView.tsx` + `use-model-adapters.ts`）：候选清单
       前判 `error !== null && candidates.length === 0` ⇒ 内联错误块（原因 + 重试 +
       「去设置 → 远程模型」并列，让真没配的路径仍在）。
    3. **模式契约**（`use-mode-contract-usage.ts` + `ModeContractView.tsx` +
       `ModeContractEditorView.tsx`）：`workflowsQ` / `adaptersQ` 任一 `isError` ⇒
       `usageError` 透出，页眉那一行「N 条工作流 · N 个适配器」在 error 档改念
       「使用量读取失败」；per-mode 徽标不动（它们读的是 `usage.get(mode)`，
       `usageError` 非 null 时那一份数字本身就不可信，视图当前只在页眉汇总，
       这一格先按汇总口径收；后续要挪到徽标层再单开）。
    4. **ComfyUI 控制台**（`use-comfyui-control.ts` + `ComfyuiControlView.tsx` +
       `comfyui-control-config.ts`）：`comfyStatusQ.isError` 且无 `data` 时透出
       `statusError`；`comfyDotState(status, flags, unreachable)` 与
       `comfyStatusParts(status, flags, unreachable)` 加第三参 `unreachable`，
       「什么都没答复」时 dot 从 `down` 换成 `idle`（不是红色「未运行」）、文案
       「ComfyUI 状态读取失败」；「启动 ComfyUI」按钮 `disabled` 加 `|| unreachable`
       （验收硬要求：读失败时不许点启动，避免用户据旧结论起第二个实例）。
    5. **参考素材库**（`use-reference-library.ts` + `ReferenceLibrary.tsx`）：
       `listQ.isError` ⇒ `error`，`items.length === 0 && error !== null` 时进
       `ReadErrorState`，不再落「参考素材库还没有导入数据 + 打开数据目录核对文件」。
    6. **资产目录树**（`use-asset-folders.ts` + `AssetFolderTree.tsx`）：
       `treeQ.isError` ⇒ `error` + `retry`；树根顶部加一条行内 `role=alert` 提示 +
       重试（分类根节点仍照常列，用户能继续选分类），不再让「七个分类计数变 0 +
       自己建的子目录整棵不出现」冒充真的空。
    7. **角色库**（`use-character-library.ts` + `CharacterLibrary.tsx`）：
       `listQ.isError` ⇒ `listError`；`items.length === 0 && listError !== null`
       时进 `ReadErrorState title="角色库读取失败"`，不再显示「角色库还是空的」+
       「预置一批角色」引导用户做与根因无关的动作。
    8. **资产列表**（`use-asset-library.ts` + `AssetLibrary.tsx`）：`listQ.isError`
       ⇒ `listError`（`retry` 复用既有 `refresh`）；同样在 error 档不再显示
       「『某分类』还没有资产」+ 上传 / 去历史页挑结果的引导。
    9. **漫剧工作流包**（`use-anime-workflow-pack.ts` + `AnimeWorkflowPackPanel.tsx`）：
       `candidatesQuery.isError` ⇒ `error` + `retry`；`candidates.length === 0 &&
       error !== null` 时进 `ReadErrorState title="漫剧工作流包扫描失败"`，不再
       说「未发现可识别的漫剧工作流 + 先放 .json 再重扫」。
  - **用例**：`ProjectOutputs.test.tsx` / `ReferenceLibrary.test.tsx` /
    `ModelAdaptersView.test.tsx` / `CharacterLibrary.test.tsx` 各钉住「列表查询失败时
    视图进入 error 档而非 empty 档」（验收至少覆盖这四处）；`ComfyuiControlView.test.tsx`
    钉住「状态查询失败 ⇒ 文案『状态读取失败』+『启动』禁用」；
    `ModeContractEditorView.test.tsx` 钉住「`usageError` 非 null ⇒ 那一行不再显示 0」。
