"use client";

import { DetailBody } from "./sections/DetailBody";
import type { DetailTab } from "./workflow-library-detail-config";
import type { WorkflowRow } from "./workflow-library-config";
import type { WorkflowLibraryDetailController } from "./hooks/use-workflow-library-detail";

export type WorkflowLibraryDetailBodyPaneProps = {
  controller: WorkflowLibraryDetailController;
  tab: DetailTab;
  workflow: WorkflowRow;
};

/** 详情主体页签内容：把 controller 的当前模式 / IO / 回调透传给 DetailBody。 */
export const WorkflowLibraryDetailBodyPane = ({
  controller,
  tab,
  workflow,
}: WorkflowLibraryDetailBodyPaneProps) => {
  const { metaEditor } = controller;
  return (
    <DetailBody
      activeMode={controller.activeMode}
      isLoading={controller.isLoading}
      meta={{
        modes: metaEditor.modes,
        defaultMode: metaEditor.defaultMode,
        /* 画布卡片上的模式下拉同时改当前模式与默认模式（既有口径：
         * 在这一排选模式 = 选默认模式，落库）。 */
        onModeChange: (code) => {
          controller.setActiveMode(code);
          void metaEditor.patchModes(metaEditor.modes, code);
        },
      }}
      onPatchParamMap={(next) => metaEditor.patchParamMap(next)}
      onSeedModeChange={(ioKey, mode) => {
        void metaEditor.patchSeedMode(ioKey, mode);
      }}
      paramMap={controller.paramMap}
      sourceData={controller.sourceData}
      tab={tab}
      usable={controller.usable}
      workflow={workflow}
      workflowIO={controller.workflowIO}
    />
  );
};
