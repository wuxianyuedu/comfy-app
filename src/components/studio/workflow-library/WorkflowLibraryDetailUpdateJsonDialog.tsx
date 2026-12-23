"use client";

import type { WorkflowRow } from "./workflow-library-config";
import type { useWorkflowUpdateFromJson } from "./hooks/use-workflow-update-from-json";
import { UpdateJsonModal } from "./UpdateJsonModal";

export type WorkflowLibraryDetailUpdateJsonDialogProps = {
  onClose: () => void;
  onGoToIO: () => void;
  open: boolean;
  updateJson: ReturnType<typeof useWorkflowUpdateFromJson>;
  workflow: WorkflowRow;
};

/** 在线工作流「从 JSON 更新」弹窗：提交后断线报告就地展示（全部保持时自动关闭）。 */
export const WorkflowLibraryDetailUpdateJsonDialog = ({
  onClose,
  onGoToIO,
  open,
  updateJson,
  workflow,
}: WorkflowLibraryDetailUpdateJsonDialogProps) => {
  return (
    <UpdateJsonModal
      key={workflow.id}
      onClose={onClose}
      onGoToIO={onGoToIO}
      onSubmit={(raw) => {
        void updateJson.submit(workflow.id, raw).then((report) => {
          if (report !== null && report.broken.length === 0 && report.droppedIOKeys.length === 0) {
            onClose();
          }
        });
      }}
      open={open}
      report={updateJson.report}
      submitting={updateJson.submitting}
      workflowName={workflow.name}
    />
  );
};
