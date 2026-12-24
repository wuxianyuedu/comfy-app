"use client";

import { DetailHeader } from "./sections/DetailHeader";
import type { WorkflowRow } from "./workflow-library-config";
import type { WorkflowLibraryDetailController } from "./hooks/use-workflow-library-detail";

export type WorkflowLibraryDetailHeaderSectionProps = {
  busyUpdateJson: boolean;
  controller: WorkflowLibraryDetailController;
  onTest: () => void;
  onUpdateJson: () => void;
  workflow: WorkflowRow;
};

/** 工作流详情头部：把 controller 的字段与操作透传给 DetailHeader。 */
export const WorkflowLibraryDetailHeaderSection = ({
  busyUpdateJson,
  controller,
  onTest,
  onUpdateJson,
  workflow,
}: WorkflowLibraryDetailHeaderSectionProps) => {
  return (
    <DetailHeader
      busyConvertOfficial={controller.busyConvertOfficial}
      busyDownload={controller.busyDownload}
      busyExport={controller.busyExport}
      busyPublish={controller.busyPublish}
      busyResync={controller.busyResync}
      busyToggleEnabled={controller.busyToggleEnabled}
      busyUpdateJson={busyUpdateJson}
      canConvertOfficial={controller.canConvertOfficial}
      canExportLocal={controller.canExportLocal}
      canPublish={controller.canPublish}
      canResync={controller.canResync}
      devTimeout={controller.devTimeout}
      enabled={controller.enabled}
      isTechnical={controller.isTechnical}
      meta={controller.metaEditor}
      missing={controller.missing}
      onConvertOfficial={controller.actions.convertOfficial}
      onDelete={controller.actions.remove}
      onDownload={controller.actions.download}
      onEdit={controller.actions.edit}
      onExportForLocalEdit={controller.actions.exportLocal}
      onOpenDownloadDir={controller.actions.openDownloadDir}
      onPublish={controller.actions.publish}
      onResync={controller.actions.resync}
      onTest={onTest}
      onToggleEnabled={controller.actions.toggleEnabled}
      onUpdateJson={onUpdateJson}
      showUpdateJson={controller.canExportLocal}
      usable={controller.usable}
      workflow={workflow}
    />
  );
};
