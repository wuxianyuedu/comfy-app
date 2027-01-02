/**
 * react-doctor 存量挂账 · 第 2/2 份（ISSUE #6444 第三批，2026-12-10）。
 *
 * 从 `./oxlint-react-doctor-ledger.mjs` 按份切出：合并后的名单连同块注释一起放不下
 * `max-lines` 400 行（本仓硬口径，台账类也不给自己开豁免）。口径、路径的 glob 转义、
 * 清账记法与逐条读数都在那份模块的文件头与台账 §4.3 / §4.4 里，本文件只是数据。
 *
 * @type {Array<{files: Array<string>, rules: import("oxlint").DummyRuleMap, expiresOn: string}>}
 */
export const reactDoctorLedgerOverridesPart = [
  {
    /* `no-tiny-text`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/panels/RequiredSummary.tsx",
      "src/components/studio/workflow/WorkflowNodeJsonPopover.tsx",
      "src/components/studio/canvas/PackageFooter.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/debug/DebugChainFooter.tsx",
      "src/components/studio/project-canvas/WorkflowNodeArdot.tsx",
    ],
    rules: { "react-doctor/no-tiny-text": "off" },
  },
  {
    /* `no-json-parse-stringify-clone`：6 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/panels/RequiredSummary.tsx",
      "src/components/studio/workflow/WorkflowNodeJsonPopover.tsx",
      "src/components/studio/canvas/PackageFooter.tsx",
      "src/components/studio/canvas/RgthreeBodies.tsx",
      "src/components/studio/debug/DebugChainFooter.tsx",
    ],
    rules: { "react-doctor/no-inline-exhaustive-style": "off" },
  },
  {
    /* `no-img-without-dimensions`：5 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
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
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/project-canvas/CanvasNode/hooks/use-workflow-io.ts",
      "src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts",
      "src/components/workshop/hooks/use-model-test-reprint.ts",
    ],
    rules: { "react-doctor/no-pass-live-state-to-parent": "off" },
  },
  {
    /* `no-ref-current-in-render`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/project-canvas/ImageGenerationPanel.tsx",
      "src/components/studio/project-canvas/hooks/use-cancel-task.ts",
      "src/components/workshop/hooks/use-workshop-production-sync.ts",
    ],
    rules: { "react-doctor/no-ref-current-in-render": "off" },
  },
  {
    /* `async-parallel`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/env.js",
      "src/lib/comfyui/executor-finalize.ts",
      "src/server/api/routers/character-library.ts",
    ],
    rules: { "react-doctor/async-parallel": "off" },
  },
  {
    /* `zod-v4-no-deprecated-schema-apis`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/lib/codefilm/action-library.ts",
      "src/lib/codefilm/contract-schema.ts",
      "src/lib/codefilm/season-contract.ts",
    ],
    rules: { "react-doctor/zod-v4-no-deprecated-schema-apis": "off" },
  },
  {
    /* `effect-needs-cleanup`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/logs/use-launch-timings.ts",
      "src/components/ui/code-block.tsx",
      "src/components/ui/use-draggable-position.ts",
    ],
    rules: { "react-doctor/effect-needs-cleanup": "off" },
  },
  {
    /* `no-loading-flag-reset-outside-finally`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/history/hooks/use-history-selection.ts",
      "src/components/studio/workflow-library/hooks/use-workflow-batch.ts",
    ],
    rules: { "react-doctor/no-loading-flag-reset-outside-finally": "off" },
  },
  {
    /* `no-placeholder-only-field`：3 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/project-home/SeriesCharacterLibrary.tsx",
      "src/components/studio/project-home/SeriesOrganizer.tsx",
      "src/components/workshop/AttributeMultiSelect.tsx",
    ],
    rules: { "react-doctor/no-placeholder-only-field": "off" },
  },
  {
    /* `rerender-memo-with-default-value`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/project-canvas/WorkflowNode.tsx",
      "src/components/studio/workflow-library/WorkflowLibraryList.tsx",
    ],
    rules: { "react-doctor/rerender-memo-with-default-value": "off" },
  },
  {
    /* `no-locale-format-in-render`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/app/[(]main[)]/settings/components/ObjectInfoCacheSection.tsx",
      "src/components/studio/workflow-library/sections/WorkflowVersionsTab.tsx",
    ],
    rules: { "react-doctor/no-locale-format-in-render": "off" },
  },
  {
    /* `no-prop-callback-in-render`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/workflow/WorkflowNodeJsonPopover.tsx",
      "src/components/ui/use-draggable-position.test.tsx",
    ],
    rules: { "react-doctor/no-prop-callback-in-render": "off" },
  },
  {
    /* `js-cache-property-access`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/lib/comfyui/workflow-detail-raw-inputs.ts",
      "src/server/api/routers/character-library.ts",
    ],
    rules: { "react-doctor/js-cache-property-access": "off" },
  },
  {
    /* `rendering-hydration-no-flicker`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/assets/hooks/use-asset-folders.ts",
      "src/components/studio/assets/hooks/use-asset-library.ts",
    ],
    rules: { "react-doctor/rendering-hydration-no-flicker": "off" },
  },
  {
    /* `no-hover-only-reveal`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: [
      "src/components/studio/project-canvas/HistoryPanel.tsx",
      "src/components/workshop/ReferenceImageField.tsx",
    ],
    rules: { "react-doctor/no-hover-only-reveal": "off" },
  },
  {
    /* `no-ungated-tailwind-animation`：2 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/ui/sonner.tsx", "src/components/ui/ui-kit-gallery-actions.tsx"],
    rules: { "react-doctor/no-ungated-tailwind-animation": "off" },
  },
  {
    /* `no-redundant-display-class`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/project-canvas/CanvasNode/CanvasNodePrimitives.tsx"],
    rules: { "react-doctor/no-redundant-display-class": "off" },
  },
  {
    /* `no-eager-new-in-use-state-initializer`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/ui/multi-mode-select.tsx"],
    rules: { "react-doctor/no-eager-new-in-use-state-initializer": "off" },
  },
  {
    /* `zod-v4-prefer-top-level-string-formats`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/server/api/routers/task.ts"],
    rules: { "react-doctor/zod-v4-prefer-top-level-string-formats": "off" },
  },
  {
    /* `no-enter-submit-without-ime-composition-guard`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/ui/json-viewer.tsx"],
    rules: { "react-doctor/no-enter-submit-without-ime-composition-guard": "off" },
  },
  {
    /* `rendering-conditional-render`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/workflow/WorkflowImagePreview.tsx"],
    rules: { "react-doctor/rendering-conditional-render": "off" },
  },
  {
    /* `no-layout-transition-inline`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/canvas/RgthreeBodies.tsx"],
    rules: { "react-doctor/no-layout-transition-inline": "off" },
  },
  {
    /* `no-set-state-after-await-in-effect`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/ui/code-block.tsx"],
    rules: { "react-doctor/no-set-state-after-await-in-effect": "off" },
  },
  {
    /* `no-derived-useState`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/project-home/SeriesOrganizer.tsx"],
    rules: { "react-doctor/no-derived-useState": "off" },
  },
  {
    /* `no-unguarded-browser-global-in-render-or-hook-init`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/workshop/ScriptMarkdownEditor.tsx"],
    rules: { "react-doctor/no-unguarded-browser-global-in-render-or-hook-init": "off" },
  },
  {
    /* `no-hydration-branch-on-browser-global`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/characters/CharacterTagFilter.tsx"],
    rules: { "react-doctor/no-hydration-branch-on-browser-global": "off" },
  },
  {
    /* `no-invisible-focus-control`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/characters/CharacterCard.tsx"],
    rules: { "react-doctor/no-invisible-focus-control": "off" },
  },
  {
    /* `no-tailwind-layout-transition`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/ui/navigation-menu.tsx"],
    rules: { "react-doctor/no-tailwind-layout-transition": "off" },
  },
  {
    /* `rerender-state-only-in-handlers`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/workshop/ReworkRegionPicker.tsx"],
    rules: { "react-doctor/rerender-state-only-in-handlers": "off" },
  },
  {
    /* `no-chain-state-updates`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/console/ConsoleOutput.tsx"],
    rules: { "react-doctor/no-chain-state-updates": "off" },
  },
  {
    /* `nextjs-no-side-effect-in-get-handler`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/app/api/generated/[[]...path[]]/route.ts"],
    rules: { "react-doctor/nextjs-no-side-effect-in-get-handler": "off" },
  },
  {
    /* `prefer-dvh-over-vh`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/components/studio/shell/ShellTabs.tsx"],
    rules: { "react-doctor/prefer-dvh-over-vh": "off" },
  },
  {
    /* `no-unguarded-browser-global-at-module-scope`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/server/codefilm/three-page-script.ts"],
    rules: { "react-doctor/no-unguarded-browser-global-at-module-scope": "off" },
  },
  {
    /* `async-defer-await`：1 份（2026-12-10 探针）。逐字路径，新增文件不继承。 */
    expiresOn: "2027-03-31",
    files: ["src/app/api/update-check/route.ts"],
    rules: { "react-doctor/async-defer-await": "off" },
  },
];
