/**
 * react-doctor 存量挂账 · 第 3/3 份（本体补开时按当前主干重算增补）。
 *
 * 第 1/2 份是 2026-12-10 的探针快照；本体补开后，主干两周新增
 * 的代码带来 92 个新的「规则 × 文件」命中（25 条规则）。它们与 1/2 份同口径 ——
 * 逐字路径、新增文件不继承豁免、清一份删一行 —— 只按分份单独装着，避免顶破
 * `max-lines` 400 行。口径与判据见 `./oxlint-react-doctor-ledger.mjs` 文件头。
 *
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap, expiresOn: string}>} */
export const reactDoctorLedgerOverridesPart = [
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/codefilm/hooks/use-codefilm-workspace.ts"],
    rules: { "react-doctor/effect-needs-cleanup": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/server/api/routers/character-library-generation.ts"],
    rules: { "react-doctor/js-cache-property-access": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/app/[(]main[)]/settings/components/AppearanceSectionParts.tsx",
      "src/components/studio/queue/hooks/use-queue-batch-actions.ts",
      "src/components/studio/research/hooks/use-research-library.ts",
      "src/components/studio/workflow-form/DynamicWorkflowForm/hooks/use-dynamic-workflow-form-derived.ts",
      "src/components/studio/workflow-form/hooks/use-aspect-megapixel-state.ts",
      "src/components/studio/workflow-library/reference-loader/ReferenceLoaderPresetModalParts.tsx",
      "src/components/ui/multi-select-menu.tsx",
      "src/components/workshop/ModelAdaptersViewParts-2.tsx",
      "src/components/workshop/hooks/model-test-session.ts",
      "src/components/workshop/hooks/use-model-test-catalog.ts",
      "src/components/workshop/model-adapters/AdapterViewChromeCopyDialog.tsx",
      "src/components/workshop/model-test-config-request.ts",
      "src/components/workshop/model-test-runs.ts",
      "src/components/workshop/model-test-tree-parts.ts",
      "src/lib/codefilm/blender-job.ts",
      "src/lib/comfyui/executor-cli-deps.ts",
      "src/lib/core/repository-remote-model.ts",
      "src/lib/llm/server-config.ts",
      "src/lib/workshop/mode-contract-shape.ts",
      "src/lib/workshop/script-parse.ts",
      "src/server/agent/run-engine-execs-script.ts",
      "src/server/api/routers/workflow-mutations-update.ts",
    ],
    rules: { "react-doctor/js-combine-iterations": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/workflow-library/hooks/use-workflow-import-batch.ts"],
    rules: { "react-doctor/js-flatmap-filter": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/lib/codefilm/compose-plan.ts",
      "src/server/agent/run-engine-execs-shot.ts",
      "src/server/film/workshop-compose.ts",
    ],
    rules: { "react-doctor/js-index-maps": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/characters/CharacterDetailModalParts-2.tsx",
      "src/components/studio/project-canvas/hooks/use-image-generation-selection.ts",
      "src/components/studio/research/ResearchGeneratePanel.tsx",
      "src/components/studio/research/ResearchPresetSidebar.tsx",
      "src/components/studio/styles/StyleLibrarySidebar.tsx",
      "src/components/studio/workflow-library/workflow-library-config.ts",
      "src/components/workshop/mode-contract/dialog/ModeContractEditorViewParts-2.tsx",
      "src/components/workshop/model-adapters/AdapterNav.tsx",
      "src/components/workshop/model-adapters/AdapterViewChromeCopyDialog.tsx",
      "src/lib/comfyui/executor-cli-args.ts",
      "src/lib/workflow/workflow-meta-diff.ts",
      "src/lib/workshop/mode-contract-shape.ts",
      "src/server/agent/review-parts.ts",
      "src/server/api/routers/workflow-mutations-shared.ts",
      "src/server/film/film-create.ts",
    ],
    rules: { "react-doctor/js-set-map-lookups": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/logs/use-log-panel-page.ts"],
    rules: { "react-doctor/no-adjust-state-on-prop-change": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/workflow-library/sections/WorkflowParamDiffView.tsx"],
    rules: { "react-doctor/no-all-caps-body-text": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/app/[(]main[)]/settings/components/UsageTestDialogParts.tsx",
      "src/components/studio/project-canvas/CanvasNode/ErrorPanelParts.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryCanvasParts.tsx",
      "src/components/workshop/CharacterPortraitStudioParts.tsx",
      "src/components/workshop/ScriptStage.tsx",
    ],
    rules: { "react-doctor/no-cramped-container-padding": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/project-home/SeriesOrganizerSections.tsx"],
    rules: { "react-doctor/no-derived-useState": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/shell/AppShellSidebarProjects.tsx",
      "src/components/studio/assets/AddToAssetLibraryDialog.tsx",
      "src/components/studio/project-canvas/ContentAssetNode.tsx",
    ],
    rules: { "react-doctor/no-giant-component": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/project-canvas/HistoryPanelParts.tsx"],
    rules: { "react-doctor/no-hover-only-reveal": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/workflow/WorkflowNodeJsonPopoverBody.tsx"],
    rules: { "react-doctor/no-inline-exhaustive-style": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/codefilm/CodeFilmShotCard.tsx",
      "src/components/studio/codefilm/CodeFilmWorkspaceSections.tsx",
    ],
    rules: { "react-doctor/no-locale-format-in-render": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/workflow-library/hooks/use-workflow-library-queries.ts",
      "src/components/workshop/hooks/use-model-test-native-io.ts",
      "src/components/workshop/hooks/use-script-markdown-editor-history.ts",
    ],
    rules: { "react-doctor/no-pass-data-to-parent": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/project-home/SeriesOrganizerSections.tsx"],
    rules: { "react-doctor/no-placeholder-only-field": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/research/ResearchPrefsPanel.tsx",
      "src/components/workshop/hooks/use-model-adapters-state.ts",
    ],
    rules: { "react-doctor/no-side-effect-in-state-updater-function": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/workshop/CharacterCardEditor.tsx"],
    rules: { "react-doctor/no-small-form-control-text": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/workflow/WorkflowNodeJsonPopoverBody.tsx"],
    rules: { "react-doctor/no-tiny-text": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/styles/StyleLibrary.tsx",
      "src/components/studio/workflow-form/hooks/use-wire-port-drag.ts",
      "src/components/studio/workflow-library/sections/WorkflowLibraryIoPanelParts.tsx",
      "src/components/workshop/hooks/use-workshop-pipeline-draft.ts",
    ],
    rules: { "react-doctor/prefer-module-scope-pure-function": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/workflow-library/hooks/use-workflow-library-queries.ts",
      "src/components/ui/sidebar-frame.tsx",
      "src/components/workshop/ModelTestTree.tsx",
    ],
    rules: { "react-doctor/prefer-module-scope-static-value": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: ["src/components/studio/assets/hooks/use-asset-library-parts.ts"],
    rules: { "react-doctor/rendering-hydration-no-flicker": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/history/hooks/use-history-list-row-actions.ts",
      "src/components/studio/history/hooks/use-history-list-task-actions.ts",
      "src/lib/comfyui/executor-finalize-complete-parts.ts",
      "src/lib/comfyui/executor-finalize-failure.ts",
      "src/lib/llm/server-config.ts",
      "src/server/api/routers/llm-router-workshop.ts",
      "src/server/api/workshop-audio-executor.ts",
      "src/server/api/workshop-media-executor-impl.ts",
      "src/server/film/film-create.ts",
    ],
    rules: { "react-doctor/server-sequential-independent-await": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/logs/TaskLogModalShell.tsx",
      "src/components/studio/project-canvas/CanvasNode/CanvasNodeBody.tsx",
      "src/components/studio/project-canvas/HistoryPanelParts.tsx",
    ],
    rules: { "react-doctor/shadcn-icon-button-requires-label": "off" },
  },
  {
    expiresOn: "2027-03-31",
    files: [
      "src/lib/codefilm/blender-job.ts",
      "src/lib/codefilm/builtin-camera-moves.ts",
      "src/lib/codefilm/builtin-characters.ts",
      "src/lib/codefilm/builtin-cuts.ts",
      "src/lib/codefilm/builtin-line-styles.ts",
      "src/lib/codefilm/builtins.ts",
    ],
    rules: { "react-doctor/zod-v4-no-deprecated-schema-apis": "off" },
  },
];
