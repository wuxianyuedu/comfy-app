/**
 * react-doctor 那 56 条**有存量**规则的逐文件挂账（ISSUE #6444 第三批，2026-12-10）。
 *
 * 口径与 T1 语义规则批（`oxlint.parity.config.mjs` 的 `no-unsafe-type-assertion` 块）、
 * B5 清账批同一条：**规则开给新代码，存量按逐字文件路径豁免**。名单里全是路径字面量、
 * 不用 glob —— 新增文件**不自动继承**豁免，这是刻意的。清一份就从对应那行删掉。
 *
 * 路径里带 glob 元字符的 11 份（src/app/(main)/…）用**字符类**写成 [(] 与 [)]：
 * 反斜杠转义会撞已清零的 unicorn/prefer-string-raw（check-oxlint-zero-rules 当场红），
 * 而字符类实测能命中（不转义则整块 override 对这 11 份**静默无效**）。
 *
 * 逐条处数 / 份数、为什么这批不开（阈值档要先拍阈值）见
 * `docs/audits/2026-11-04-oxlint-t1-burndown.md` 的 §4.3。
 *
 * 纯数据、零 import；由 `scripts/lib/oxlint-full-ruleset-batch.mjs` 的
 * `fullRulesetOverrides` 拼进判决面。
 *
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap}>}
 */
export const reactDoctorLedgerOverrides = [
  {
    /* `js-combine-iterations`：77 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/AppearanceSection.tsx",
      "src/app/api/feedback/publish/route.ts",
      "src/app/api/llm/models/route.ts",
      "src/app/workspace/page.tsx",
      "src/components/console/ConsoleOutput.tsx",
      "src/components/studio/ProjectCanvas.tsx",
      "src/components/studio/accessories/accessory-presets.ts",
      "src/components/studio/canvas/WorkflowSubgraphNode.tsx",
      "src/components/studio/canvas/hooks/use-canvas-settings.ts",
      "src/components/studio/costumes/costume-presets.ts",
      "src/components/studio/history/HistoryViewControls.tsx",
      "src/components/studio/history/history-detail-derive.ts",
      "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts",
      "src/components/studio/project-canvas/WorkflowNode.tsx",
      "src/components/studio/queue/hooks/use-queue-monitor.ts",
      "src/components/studio/queue/queue-monitor-config.ts",
      "src/components/studio/workflow-editor/workflow-editor-build-nodes.ts",
      "src/components/studio/workflow-form/AspectMegapixelControl.tsx",
      "src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form.ts",
      "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModal.tsx",
      "src/components/studio/workflow-library/sections/WorkflowFileDiffShared.tsx",
      "src/components/studio/workflow-library/sections/WorkflowNodeChanges.tsx",
      "src/components/update-check/hooks/use-update-check.ts",
      "src/components/workshop/ModelAdaptersView.tsx",
      "src/components/workshop/ModelCascadeSelect.tsx",
      "src/components/workshop/hooks/use-llm-config.ts",
      "src/components/workshop/hooks/use-model-test-generate.ts",
      "src/components/workshop/hooks/use-model-test.ts",
      "src/components/workshop/hooks/use-workshop-agent.ts",
      "src/components/workshop/hooks/workflow-model-test.ts",
      "src/components/workshop/mode-contract/dialog/ContractImpactPanel.tsx",
      "src/components/workshop/mode-contract/dialog/ModeContractModeNav.tsx",
      "src/components/workshop/mode-contract/mode-contract-config.ts",
      "src/components/workshop/model-adapters/AdapterNav.tsx",
      "src/components/workshop/model-adapters/AdapterViewChrome.tsx",
      "src/components/workshop/model-test-config.ts",
      "src/components/workshop/model-test-tree.ts",
      "src/components/workshop/useStoryboardPlanner.ts",
      "src/lib/agent/client.ts",
      "src/lib/agent/executor.ts",
      "src/lib/agent/server.ts",
      "src/lib/codefilm/contract-to-runs.ts",
      "src/lib/comfyui/desktop-instance.ts",
      "src/lib/comfyui/desktop-storage-paths.server.ts",
      "src/lib/comfyui/executor-cli.ts",
      "src/lib/comfyui/executor-errors.ts",
      "src/lib/comfyui/keepalive-logs.ts",
      "src/lib/comfyui/localWorkflows.ts",
      "src/lib/comfyui/workflow-subgraph-parse.ts",
      "src/lib/comfyui/zero-output-reason.ts",
      "src/lib/core/repository-user.ts",
      "src/lib/core/repository-workflow-template-version.ts",
      "src/lib/llm/api-format.ts",
      "src/lib/llm/model-catalog-client.ts",
      "src/lib/llm/prompts.ts",
      "src/lib/llm/server.ts",
      "src/lib/log/capture-streams.server.ts",
      "src/lib/log/log-run-packs.server.ts",
      "src/lib/media/asset-folders.ts",
      "src/lib/media/materials.ts",
      "src/lib/media/task-images-client.ts",
      "src/lib/perf/runtime-collector.ts",
      "src/lib/process/pnpm-resolve.ts",
      "src/lib/production/review-types.ts",
      "src/lib/production/run-types.ts",
      "src/lib/workflow/text-line-diff.ts",
      "src/lib/workflow/workflow-name-conflict.ts",
      "src/lib/workshop/controlled-rework.ts",
      "src/lib/workshop/mode-contract-registry.ts",
      "src/lib/workshop/model-mode-contract.ts",
      "src/lib/workshop/workflow-encapsulation.ts",
      "src/lib/workshop/workshop-encapsulation-status.ts",
      "src/server/agent/run-engine.ts",
      "src/server/api/routers/workflow-detail.ts",
      "src/server/api/routers/workflow-export-local-edit.ts",
      "src/server/api/routers/workflow-mutations.ts",
      "src/server/film/film-audit.ts",
    ],
    rules: { "react-doctor/js-combine-iterations": "off" },
  },
  {
    /* `no-giant-component`：52 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/LlmLocalSection.tsx",
      "src/app/[(]main[)]/settings/components/ProviderDetail.tsx",
      "src/app/[(]main[)]/settings/components/ProviderModelDialog.tsx",
      "src/app/workspace/page.tsx",
      "src/components/feedback/FeedbackDialog.tsx",
      "src/components/studio/AppShell.tsx",
      "src/components/studio/ModelTagManager.tsx",
      "src/components/studio/ProjectCanvas.tsx",
      "src/components/studio/WorkflowIOPreviewPanel.tsx",
      "src/components/studio/WorkflowNodeJsonPopover.tsx",
      "src/components/studio/assets/AssetLibrary.tsx",
      "src/components/studio/characters/CharacterDetailModal.tsx",
      "src/components/studio/characters/CharacterLibrary.tsx",
      "src/components/studio/comfyui/ComfyuiControlView.tsx",
      "src/components/studio/history/HistoryDetailModal.tsx",
      "src/components/studio/history/HistoryList.tsx",
      "src/components/studio/history/HistoryTaskCard.tsx",
      "src/components/studio/logs/LogPanel.tsx",
      "src/components/studio/project-canvas/CanvasNode/CanvasNode.tsx",
      "src/components/studio/project-canvas/CanvasNode/ErrorPanel.tsx",
      "src/components/studio/project-canvas/GlobalStepLogPanel.tsx",
      "src/components/studio/project-canvas/HistoryPanel.tsx",
      "src/components/studio/project-canvas/ImageGenerationPanel.tsx",
      "src/components/studio/project-home/SeriesOrganizer.tsx",
      "src/components/studio/queue/QueueMonitorView.tsx",
      "src/components/studio/reference-library/ReferenceLibrary.tsx",
      "src/components/studio/research/ResearchLibraryView.tsx",
      "src/components/studio/workflow-editor/WorkflowEditorInner.tsx",
      "src/components/studio/workflow-editor/WorkflowEditorTopbar.tsx",
      "src/components/studio/workflow-form/AspectMegapixelControl.tsx",
      "src/components/studio/workflow-form/DynamicWorkflowForm/DynamicWorkflowFormView.tsx",
      "src/components/studio/workflow-form/WorkflowWirePortRows.tsx",
      "src/components/studio/workflow-library/CustomNodesSettings/NodesTab.tsx",
      "src/components/studio/workflow-library/WorkflowCanvasNodePreview.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryCanvas.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryDetailView.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryList.tsx",
      "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModal.tsx",
      "src/components/studio/workflow-library/sections/DetailHeader.tsx",
      "src/components/studio/workflow-library/sections/WorkflowDiffTab.tsx",
      "src/components/ui/multi-mode-select.tsx",
      "src/components/workshop/CharacterDesigner.tsx",
      "src/components/workshop/CharacterPortraitStudio.tsx",
      "src/components/workshop/FinalComposer.tsx",
      "src/components/workshop/ModelAdaptersView.tsx",
      "src/components/workshop/ModelTestInputCard.tsx",
      "src/components/workshop/ModelTestTree.tsx",
      "src/components/workshop/ScriptMarkdownEditor.tsx",
      "src/components/workshop/ShotInspector.tsx",
      "src/components/workshop/ShotStudio.tsx",
      "src/components/workshop/VideoStudio.tsx",
      "src/components/workshop/model-adapters/AdapterViewChrome.tsx",
    ],
    rules: { "react-doctor/no-giant-component": "off" },
  },
  {
    /* `js-set-map-lookups`：39 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/LlmLocalSection.tsx",
      "src/components/console/ConsoleOutput.tsx",
      "src/components/studio/characters/CharacterDetailModal.tsx",
      "src/components/studio/characters/CharacterTagFilter.tsx",
      "src/components/studio/history/history-detail-derive.ts",
      "src/components/studio/history/hooks/use-history-selection.ts",
      "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts",
      "src/components/studio/project-canvas/ImageGenerationPanel.tsx",
      "src/components/studio/project-canvas/hooks/use-sync-refusal-notice.ts",
      "src/components/studio/research/ResearchLibraryView.tsx",
      "src/components/studio/styles/StyleLibrary.tsx",
      "src/components/studio/workflow-library/WorkflowBatchBar.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryDetailView.tsx",
      "src/components/studio/workflow-library/WorkflowPreviewUsePanel.tsx",
      "src/components/workshop/AttributeMultiSelect.tsx",
      "src/components/workshop/ModelTestComparePanel.tsx",
      "src/components/workshop/ModelTestRunHistory.tsx",
      "src/components/workshop/StoryboardPlanner.parts.tsx",
      "src/components/workshop/mode-contract/dialog/ModeContractEditorView.tsx",
      "src/components/workshop/mode-contract/hooks/use-mode-contract-history.ts",
      "src/components/workshop/mode-contract/mode-contract-config.ts",
      "src/components/workshop/model-adapters/AdapterViewChrome.tsx",
      "src/lib/comfyui/executor-cli.ts",
      "src/lib/comfyui/status.ts",
      "src/lib/core/repository-workflow-template-version.ts",
      "src/lib/llm/provider-types.ts",
      "src/lib/llm/types.ts",
      "src/lib/process/pnpm-resolve.ts",
      "src/lib/production/prompt-lint.ts",
      "src/lib/sqlite-error.ts",
      "src/lib/workshop/controlled-rework.ts",
      "src/lib/workshop/model-mode-contract.ts",
      "src/lib/workshop/reference-loader-binding.ts",
      "src/lib/workshop/storyboard-export.ts",
      "src/server/agent/review.ts",
      "src/server/api/routers/reference-loader.ts",
      "src/server/api/routers/workflow-mutations.ts",
      "src/server/film/orchestrator.ts",
      "src/server/project/delete-project-cascade.ts",
    ],
    rules: { "react-doctor/js-set-map-lookups": "off" },
  },
  {
    /* `no-cramped-container-padding`：30 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/SettingsPrimitives.tsx",
      "src/app/[(]main[)]/settings/components/UsageTestDialog.tsx",
      "src/components/studio/FilmStudioPreviewPanel.tsx",
      "src/components/studio/FilmStudioTopBar.tsx",
      "src/components/studio/assets/AddToAssetLibraryDialog.tsx",
      "src/components/studio/assets/AssetFolderTree.tsx",
      "src/components/studio/canvas/FlowNodeWidgetRows.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/canvas/SubgraphWidgetStackedString.tsx",
      "src/components/studio/debug/DebugChainFooter.tsx",
      "src/components/studio/history/HistoryTaskCard.tsx",
      "src/components/studio/history/HistoryViewControls.tsx",
      "src/components/studio/logs/TaskLogTimeline.tsx",
      "src/components/studio/project-canvas/CanvasNode/ErrorPanel.tsx",
      "src/components/studio/project-canvas/CanvasNode/ResultCard.tsx",
      "src/components/studio/project-canvas/CanvasNode/SelectedToolbar.tsx",
      "src/components/studio/project-canvas/CanvasToolbar.tsx",
      "src/components/studio/project-canvas/GlobalStepLogPanel.tsx",
      "src/components/studio/queue/QueueMonitorView.tsx",
      "src/components/studio/workflow-editor/WorkflowEditorCanvasOverlays.tsx",
      "src/components/studio/workflow-editor/WorkflowEditorTopbar.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryCanvas.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryHeader.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryList.tsx",
      "src/components/studio/workflow-library/sections/DetailBody.tsx",
      "src/components/ui/json-viewer.tsx",
      "src/components/workshop/AgentOverlay.tsx",
      "src/components/workshop/AttributeMultiSelect.tsx",
      "src/components/workshop/CharacterPortraitStudio.tsx",
      "src/components/workshop/WorkshopStageBody.tsx",
    ],
    rules: { "react-doctor/no-cramped-container-padding": "off" },
  },
  {
    /* `shadcn-icon-button-requires-label`：17 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/FilmStudioShotListPanel.tsx",
      "src/components/studio/VideoQueueModal.tsx",
      "src/components/studio/WorkflowIOPreviewPanel.tsx",
      "src/components/studio/library/ResourceLibrary.tsx",
      "src/components/studio/logs/LogPanelFooter.tsx",
      "src/components/studio/logs/LogPanelHeader.tsx",
      "src/components/studio/project-canvas/CanvasNode/CanvasNode.tsx",
      "src/components/studio/project-canvas/ContentAssetNode.tsx",
      "src/components/studio/project-canvas/HistoryPanel.tsx",
      "src/components/studio/project-canvas/MaterialLibraryContent.tsx",
      "src/components/studio/project-canvas/MaterialLibraryPanel.tsx",
      "src/components/studio/queue/QueueTaskLogModal.tsx",
      "src/components/studio/workflow-editor/WorkflowEditorTopbar.tsx",
      "src/components/studio/workflow-library/WorkflowRunLogModal.tsx",
      "src/components/studio/workflow-library/WorkflowRunRawCliModal.tsx",
      "src/components/ui/hint.stories.tsx",
      "src/components/ui/json-viewer.tsx",
    ],
    rules: { "react-doctor/shadcn-icon-button-requires-label": "off" },
  },
  {
    /* `server-sequential-independent-await`：16 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/history/hooks/use-history-list.ts",
      "src/lib/agent/executor.ts",
      "src/lib/comfyui/executor-cli.ts",
      "src/lib/comfyui/executor-finalize.ts",
      "src/lib/core/repository-model-tag.ts",
      "src/lib/core/repository-model.ts",
      "src/lib/llm/server.ts",
      "src/lib/workshop/mode-contract.server.ts",
      "src/server/api/routers/character-library.ts",
      "src/server/api/routers/film.ts",
      "src/server/api/routers/llm.ts",
      "src/server/api/routers/series-assets.ts",
      "src/server/api/routers/series.ts",
      "src/server/api/routers/workflow-model.ts",
      "src/server/codefilm/season-orchestrator.ts",
      "src/server/film/orchestrator.ts",
    ],
    rules: { "react-doctor/server-sequential-independent-await": "off" },
  },
  {
    /* `prefer-module-scope-pure-function`：11 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/api/logs/history/route.ts",
      "src/components/studio/WorkflowCanvasDecorations.tsx",
      "src/components/studio/WorkflowIOPreviewPanel.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/effects/EffectSequenceControls.tsx",
      "src/components/studio/workflow-form/WorkflowWirePortRows.tsx",
      "src/components/studio/workflow-library/hooks/use-workflow-library-detail.ts",
      "src/components/studio/workflow-library/sections/WorkflowLibraryIoPanel.tsx",
      "src/components/workshop/hooks/use-workshop-pipeline.ts",
      "src/components/workshop/mode-contract/dialog/ContractInputCatalog.tsx",
      "src/components/workshop/mode-contract/dialog/ModeContractModeNav.tsx",
    ],
    rules: { "react-doctor/prefer-module-scope-pure-function": "off" },
  },
  {
    /* `js-index-maps`：9 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/history/hooks/use-history-selection.ts",
      "src/lib/comfyui/workflow-detail-io.ts",
      "src/lib/history/task-card-meta.ts",
      "src/lib/llm/provider-types.ts",
      "src/lib/workshop/reference-loader-plan.ts",
      "src/lib/workshop/script-parse.ts",
      "src/server/agent/run-engine.ts",
      "src/server/codefilm/three-page-script.ts",
      "src/server/film/voice-track.ts",
    ],
    rules: { "react-doctor/js-index-maps": "off" },
  },
  {
    /* `js-flatmap-filter`：8 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/logs/AnsiLogText.tsx",
      "src/components/studio/workflow-library/CustomNodesSettings/hooks/use-parse-actions.ts",
      "src/components/studio/workflow-library/hooks/use-workflow-import.ts",
      "src/components/workshop/useStoryboardExtractFlow.ts",
      "src/components/workshop/useStoryboardPlanner.ts",
      "src/lib/llm/builtin-providers.server.ts",
      "src/lib/workshop/prompt-builder.ts",
      "src/lib/workshop/script-parse.ts",
    ],
    rules: { "react-doctor/js-flatmap-filter": "off" },
  },
  {
    /* `rerender-lazy-ref-init`：7 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/message-center/hooks/use-app-service-message-log.ts",
      "src/components/studio/workflow-library/hooks/use-generation-runner.ts",
      "src/components/ui/use-review-guard.ts",
      "src/components/workshop/hooks/use-character-portrait.ts",
      "src/components/workshop/hooks/use-workshop-generation.ts",
      "src/components/workshop/hooks/use-workshop-production-sync.ts",
      "src/components/workshop/mode-contract/hooks/use-mode-contract-save-queue.ts",
    ],
    rules: { "react-doctor/rerender-lazy-ref-init": "off" },
  },
  {
    /* `no-pass-data-to-parent`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/canvas/hooks/use-related-edges-highlight.ts",
      "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts",
      "src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts",
      "src/components/studio/workflow-editor/hooks/use-workflow-persistence.ts",
      "src/components/studio/workflow-library/WorkflowRunLogModal.tsx",
      "src/components/workshop/ScriptMarkdownEditor.tsx",
    ],
    rules: { "react-doctor/no-pass-data-to-parent": "off" },
  },
  {
    /* `no-fetch-response-used-without-status-check`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/message-center/hooks/use-app-service-message-log.ts",
      "src/lib/comfy/comfy-readiness-client.ts",
      "src/lib/comfyui/client.ts",
      "src/lib/llm/model-catalog-client.ts",
      "src/lib/workshop/character-portrait-client.ts",
      "src/lib/workshop/generation-api-client.ts",
    ],
    rules: { "react-doctor/no-fetch-response-used-without-status-check": "off" },
  },
  {
    /* `no-adjust-state-on-prop-change`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/HeavyViewGate.tsx",
      "src/components/studio/characters/hooks/use-character-paging.ts",
      "src/components/studio/onboarding/OnboardingWizard.tsx",
      "src/components/studio/project-canvas/hooks/use-task-step-log-stream.ts",
      "src/components/studio/workflow-library/hooks/use-default-value-seeding.ts",
      "src/components/studio/workflow-library/hooks/use-param-wiring.ts",
    ],
    rules: { "react-doctor/no-adjust-state-on-prop-change": "off" },
  },
  {
    /* `no-tiny-text`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/RequiredSummary.tsx",
      "src/components/studio/WorkflowNodeJsonPopover.tsx",
      "src/components/studio/canvas/PackageFooter.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/debug/DebugChainFooter.tsx",
      "src/components/studio/project-canvas/WorkflowNodeArdot.tsx",
    ],
    rules: { "react-doctor/no-tiny-text": "off" },
  },
  {
    /* `no-json-parse-stringify-clone`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/lib/comfyui/executor-cli.test.ts",
      "src/lib/comfyui/workflow-detail-io.test.ts",
      "src/lib/comfyui/workflow-detail-raw.test.ts",
      "src/lib/llm/builtin-providers.test.ts",
      "src/lib/workflow/builtin-workflows/registry.test.ts",
      "src/lib/workshop/model-mode-contract.test.ts",
    ],
    rules: { "react-doctor/no-json-parse-stringify-clone": "off" },
  },
  {
    /* `no-all-caps-body-text`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/SidebarTabSection.tsx",
      "src/components/studio/workflow-library/UpdateJsonModal.tsx",
      "src/components/studio/workflow-library/WorkflowCanvasNodePreview.tsx",
      "src/components/studio/workflow-library/sections/WorkflowVersionsTab.tsx",
      "src/components/workshop/StoryboardPlanner.tsx",
    ],
    rules: { "react-doctor/no-all-caps-body-text": "off" },
  },
  {
    /* `no-side-effect-in-state-updater-function`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/effects/SpriteSheetPreview.tsx",
      "src/components/studio/hooks/use-recent-projects.ts",
      "src/components/studio/workflow-library/hooks/use-generation-runner.ts",
      "src/components/workshop/FinalComposer.tsx",
      "src/components/workshop/hooks/use-model-adapters.ts",
    ],
    rules: { "react-doctor/no-side-effect-in-state-updater-function": "off" },
  },
  {
    /* `no-small-form-control-text`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/WorkflowNodeArdot.tsx",
      "src/components/studio/workflow-form/WorkflowWirePortRows.tsx",
      "src/components/workshop/AttributeMultiSelect.tsx",
      "src/components/workshop/CharacterDesigner.tsx",
      "src/components/workshop/model-adapters/AdapterMappingRows.tsx",
    ],
    rules: { "react-doctor/no-small-form-control-text": "off" },
  },
  {
    /* `no-inline-exhaustive-style`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/RequiredSummary.tsx",
      "src/components/studio/WorkflowNodeJsonPopover.tsx",
      "src/components/studio/canvas/PackageFooter.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/debug/DebugChainFooter.tsx",
    ],
    rules: { "react-doctor/no-inline-exhaustive-style": "off" },
  },
  {
    /* `no-img-without-dimensions`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/effects/SpriteSheetPreview.playback.test.tsx",
      "src/components/studio/effects/SpriteSheetPreview.test.tsx",
      "src/components/studio/faces/FaceLibrary.test.tsx",
      "src/components/studio/research/ResearchLibraryView.test.tsx",
      "src/components/studio/styles/StyleLibrary.test.tsx",
    ],
    rules: { "react-doctor/no-img-without-dimensions": "off" },
  },
  {
    /* `server-hoist-static-io`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/api/dev/last-exit/route.ts",
      "src/app/api/dev/launch-timings/route.ts",
      "src/app/api/helper/install/route.ts",
      "src/app/api/schema/push/route.ts",
      "src/app/api/schema/route.ts",
    ],
    rules: { "react-doctor/server-hoist-static-io": "off" },
  },
  {
    /* `no-impure-state-updater`：4 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/effects/SpriteSheetPreview.tsx",
      "src/components/studio/hooks/use-recent-projects.ts",
      "src/components/studio/workflow-library/hooks/use-generation-runner.ts",
      "src/components/workshop/FinalComposer.tsx",
    ],
    rules: { "react-doctor/no-impure-state-updater": "off" },
  },
  {
    /* `prefer-module-scope-static-value`：4 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/CanvasPanelToolbar.tsx",
      "src/components/studio/workflow-library/hooks/use-workflow-library.ts",
      "src/components/ui/sidebar.tsx",
      "src/components/ui/sonner.tsx",
    ],
    rules: { "react-doctor/prefer-module-scope-static-value": "off" },
  },
  {
    /* `no-pass-live-state-to-parent`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts",
      "src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts",
      "src/components/workshop/hooks/use-model-test-reprint.ts",
    ],
    rules: { "react-doctor/no-pass-live-state-to-parent": "off" },
  },
  {
    /* `no-ref-current-in-render`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/ImageGenerationPanel.tsx",
      "src/components/studio/project-canvas/hooks/use-cancel-task.ts",
      "src/components/workshop/hooks/use-workshop-production-sync.ts",
    ],
    rules: { "react-doctor/no-ref-current-in-render": "off" },
  },
  {
    /* `async-parallel`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/env.js",
      "src/lib/comfyui/executor-finalize.ts",
      "src/server/api/routers/character-library.ts",
    ],
    rules: { "react-doctor/async-parallel": "off" },
  },
  {
    /* `zod-v4-no-deprecated-schema-apis`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/lib/codefilm/action-library.ts",
      "src/lib/codefilm/contract-schema.ts",
      "src/lib/codefilm/season-contract.ts",
    ],
    rules: { "react-doctor/zod-v4-no-deprecated-schema-apis": "off" },
  },
  {
    /* `effect-needs-cleanup`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/logs/use-launch-timings.ts",
      "src/components/ui/code-block.tsx",
      "src/components/ui/use-draggable-position.ts",
    ],
    rules: { "react-doctor/effect-needs-cleanup": "off" },
  },
  {
    /* `no-loading-flag-reset-outside-finally`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/history/hooks/use-history-selection.ts",
      "src/components/studio/workflow-library/hooks/use-workflow-batch.ts",
      "src/components/workshop/hooks/use-workshop-agent.ts",
    ],
    rules: { "react-doctor/no-loading-flag-reset-outside-finally": "off" },
  },
  {
    /* `no-placeholder-only-field`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-home/SeriesCharacterLibrary.tsx",
      "src/components/studio/project-home/SeriesOrganizer.tsx",
      "src/components/workshop/AttributeMultiSelect.tsx",
    ],
    rules: { "react-doctor/no-placeholder-only-field": "off" },
  },
  {
    /* `rerender-memo-with-default-value`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/WorkflowNode.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryList.tsx",
    ],
    rules: { "react-doctor/rerender-memo-with-default-value": "off" },
  },
  {
    /* `no-locale-format-in-render`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/app/[(]main[)]/settings/components/ObjectInfoCacheSection.tsx",
      "src/components/studio/workflow-library/sections/WorkflowVersionsTab.tsx",
    ],
    rules: { "react-doctor/no-locale-format-in-render": "off" },
  },
  {
    /* `no-prop-callback-in-render`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/WorkflowNodeJsonPopover.tsx",
      "src/components/ui/use-draggable-position.test.tsx",
    ],
    rules: { "react-doctor/no-prop-callback-in-render": "off" },
  },
  {
    /* `js-cache-property-access`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/lib/comfyui/workflow-detail-raw-inputs.ts",
      "src/server/api/routers/character-library.ts",
    ],
    rules: { "react-doctor/js-cache-property-access": "off" },
  },
  {
    /* `rendering-hydration-no-flicker`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/assets/hooks/use-asset-folders.ts",
      "src/components/studio/assets/hooks/use-asset-library.ts",
    ],
    rules: { "react-doctor/rendering-hydration-no-flicker": "off" },
  },
  {
    /* `no-hover-only-reveal`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: [
      "src/components/studio/project-canvas/HistoryPanel.tsx",
      "src/components/workshop/ReferenceImageField.tsx",
    ],
    rules: { "react-doctor/no-hover-only-reveal": "off" },
  },
  {
    /* `no-ungated-tailwind-animation`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/ui/sonner.tsx", "src/components/ui/ui-kit-gallery-actions.tsx"],
    rules: { "react-doctor/no-ungated-tailwind-animation": "off" },
  },
  {
    /* `no-redundant-display-class`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/project-canvas/CanvasNode/CanvasNodePrimitives.tsx"],
    rules: { "react-doctor/no-redundant-display-class": "off" },
  },
  {
    /* `no-eager-new-in-use-state-initializer`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/ui/multi-mode-select.tsx"],
    rules: { "react-doctor/no-eager-new-in-use-state-initializer": "off" },
  },
  {
    /* `zod-v4-prefer-top-level-string-formats`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/server/api/routers/task.ts"],
    rules: { "react-doctor/zod-v4-prefer-top-level-string-formats": "off" },
  },
  {
    /* `no-enter-submit-without-ime-composition-guard`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/ui/json-viewer.tsx"],
    rules: { "react-doctor/no-enter-submit-without-ime-composition-guard": "off" },
  },
  {
    /* `rendering-conditional-render`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/WorkflowImagePreview.tsx"],
    rules: { "react-doctor/rendering-conditional-render": "off" },
  },
  {
    /* `no-layout-transition-inline`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/canvas/RgthreeBodies.tsx"],
    rules: { "react-doctor/no-layout-transition-inline": "off" },
  },
  {
    /* `no-set-state-after-await-in-effect`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/ui/code-block.tsx"],
    rules: { "react-doctor/no-set-state-after-await-in-effect": "off" },
  },
  {
    /* `no-derived-useState`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/project-home/SeriesOrganizer.tsx"],
    rules: { "react-doctor/no-derived-useState": "off" },
  },
  {
    /* `no-unguarded-browser-global-in-render-or-hook-init`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/workshop/ScriptMarkdownEditor.tsx"],
    rules: { "react-doctor/no-unguarded-browser-global-in-render-or-hook-init": "off" },
  },
  {
    /* `no-hydration-branch-on-browser-global`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/characters/CharacterTagFilter.tsx"],
    rules: { "react-doctor/no-hydration-branch-on-browser-global": "off" },
  },
  {
    /* `no-invisible-focus-control`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/characters/CharacterCard.tsx"],
    rules: { "react-doctor/no-invisible-focus-control": "off" },
  },
  {
    /* `no-tailwind-layout-transition`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/ui/navigation-menu.tsx"],
    rules: { "react-doctor/no-tailwind-layout-transition": "off" },
  },
  {
    /* `rerender-state-only-in-handlers`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/workshop/ReworkRegionPicker.tsx"],
    rules: { "react-doctor/rerender-state-only-in-handlers": "off" },
  },
  {
    /* `no-chain-state-updates`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/console/ConsoleOutput.tsx"],
    rules: { "react-doctor/no-chain-state-updates": "off" },
  },
  {
    /* `nextjs-no-side-effect-in-get-handler`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/app/api/generated/[[]...path[]]/route.ts"],
    rules: { "react-doctor/nextjs-no-side-effect-in-get-handler": "off" },
  },
  {
    /* `prefer-dvh-over-vh`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/components/studio/ShellTabs.tsx"],
    rules: { "react-doctor/prefer-dvh-over-vh": "off" },
  },
  {
    /* `no-unguarded-browser-global-at-module-scope`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/server/codefilm/three-page-script.ts"],
    rules: { "react-doctor/no-unguarded-browser-global-at-module-scope": "off" },
  },
  {
    /* `async-defer-await`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    files: ["src/app/api/update-check/route.ts"],
    rules: { "react-doctor/async-defer-await": "off" },
  },
];
