## Added

- **测试模型 seed 控件支持 ComfyUI 四态（#6458）**：本地工作流候选的 seed 输入行旁挂上
  「控件后行为」chip（复用 `ui/seed-mode-button` 的 `SeedModeButton`：固定值 / 递增值 / 递减值 /
  随机值）。选中的四态存进该格表单值（`seed-mode` 键），生成时经 `buildLibraryWorkflowInput` 的
  `seedModeOverride` 下发成 ComfyUI 的 `control_after_generate`，**优先级压过工作流 IO 条目自配与
  契约默认**（原 #6514 只按条目 > 契约两级）。远端 / 对话通道没有 seed 节点，如实不挂 chip。
  验收：选「随机值」每次生成 seed 变化、「固定值」不变；请求详情「本地提交」行可见
  `control_after_generate` 落点。运行记录的「N 项参数」计数排除该非端口键。

## Changed

- 抽出 `model-test-generating.ts`（`GeneratingIndex` / `summarizeGeneratingSessions`）与
  `workshop-workflow-option.ts`（`toWorkflowOption`）：`model-test-config.ts` / `generation-client.ts`
  越过推荐规模，本次改动按职责各拆一块（引用方 `use-model-test` / `use-model-test.test` 同步改到新模块）。
