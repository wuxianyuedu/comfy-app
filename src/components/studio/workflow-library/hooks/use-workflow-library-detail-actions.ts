"use client";

import { useMemo } from "react";
import type { WorkflowLibraryDetailProps } from "../workflow-library-detail-config";
import type { WorkflowLibraryDetailActions } from "./use-workflow-library-detail-parts";

type ActionProps = Pick<
  WorkflowLibraryDetailProps,
  | "workflow"
  | "onToggleEnabled"
  | "onEdit"
  | "onDelete"
  | "onDownload"
  | "onOpenDownloadDir"
  | "onResync"
  | "onConvertToOnline"
  | "onConvertToOfficial"
  | "onPublishToOnline"
  | "onExportForLocalEdit"
>;

export function useWorkflowLibraryDetailActions(props: ActionProps): WorkflowLibraryDetailActions {
  const {
    workflow,
    onToggleEnabled,
    onEdit,
    onDelete,
    onDownload,
    onOpenDownloadDir,
    onResync,
    onConvertToOnline,
    onConvertToOfficial,
    onPublishToOnline,
    onExportForLocalEdit,
  } = props;

  const actions = useMemo<WorkflowLibraryDetailActions>(
    () => ({
      toggleEnabled: (enabled: boolean) => {
        if (workflow) {
          void onToggleEnabled?.(workflow.id, enabled);
        }
      },
      edit: () => {
        if (workflow) {
          onEdit(workflow.id);
        }
      },
      remove: () => {
        if (workflow) {
          onDelete(workflow.id, workflow.name);
        }
      },
      download: () => {
        if (workflow) {
          onDownload(workflow.id, workflow.name);
        }
      },
      /* 与「下载」同一屏、不需要选中态的工作流上下文：下载是我们发起的动作，
         「打开下载目录」是它的落点，用户在任何一行上点它都该到同一个地方去。 */
      openDownloadDir: () => {
        onOpenDownloadDir();
      },
      resync: () => {
        if (workflow) {
          onResync(workflow.id, workflow.name);
        }
      },
      convertOfficial: () => {
        if (workflow) {
          onConvertToOfficial(workflow.id, workflow.name);
        }
      },
      convert: () => {
        if (workflow) {
          onConvertToOnline(workflow.id, workflow.name);
        }
      },
      publish: () => {
        if (workflow) {
          onPublishToOnline(workflow.id, workflow.name);
        }
      },
      exportLocal: () => {
        if (workflow) {
          onExportForLocalEdit(workflow.id, workflow.name);
        }
      },
    }),
    [
      workflow,
      onToggleEnabled,
      onEdit,
      onDelete,
      onDownload,
      onOpenDownloadDir,
      onResync,
      onConvertToOnline,
      onConvertToOfficial,
      onPublishToOnline,
      onExportForLocalEdit,
    ],
  );

  return actions;
}
