"use client";

import { Button } from "~/components/ui/button";
import { ResizablePanel } from "~/components/ui/resizable";
import { WorkflowLibraryDetail } from "./WorkflowLibraryDetail";
import type { WorkflowLibraryController } from "./hooks/use-workflow-library";

const WorkflowLibraryDetailSkeleton = () => (
  <div aria-label="正在加载工作流详情" className="flex h-full flex-col gap-3 p-4" role="status">
    <div className="flex items-center gap-2">
      <div className="bg-subtle h-6 w-52 rounded-md" />
      <div className="bg-subtle ml-auto h-7 w-24 rounded-md" />
    </div>
    <div className="border-border-strong flex gap-4 border-b pb-2">
      {Array.from({ length: 5 }).map((_, index) => (
        <div className="bg-subtle h-4 w-14 rounded-md" key={index} />
      ))}
    </div>
    <div className="flex flex-col gap-2 pt-1">
      {Array.from({ length: 5 }).map((_, index) => (
        <div className="bg-surface-2 h-9 rounded-lg" key={index} />
      ))}
    </div>
  </div>
);

const HiddenSelectionNotice = (props: { name: string; onClear: () => void }) => (
  <div className="border-warning/30 bg-warning-soft text-warning-strong mx-4 mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs">
    <span>当前选中的工作流「{props.name}」不在筛选结果中。</span>
    <Button
      className="text-warning-strong h-auto shrink-0 px-0 underline underline-offset-2"
      onClick={props.onClear}
      size="xs"
      type="button"
      variant="link"
    >
      清除筛选
    </Button>
  </div>
);

export const WorkflowLibraryDetailPane = ({
  c,
  detailOpenedAtRef,
}: {
  c: WorkflowLibraryController;
  detailOpenedAtRef: { current: number | null };
}) => (
  <ResizablePanel defaultSize="70" minSize="40">
    <div className="h-full min-w-0 overflow-hidden">
      {c.loading && c.libraryEmpty ? (
        <WorkflowLibraryDetailSkeleton />
      ) : (
        <>
          {c.selectedHiddenByFilter && c.selectedRow ? (
            <HiddenSelectionNotice name={c.selectedRow.name} onClear={c.clearFilters} />
          ) : null}
          <WorkflowLibraryDetail
            allModelTags={c.modelTags}
            isBundleBusy={c.isBundleBusy}
            isConvertBusy={c.isConvertBusy}
            isExportBusy={c.isExportBusy}
            isPublishBusy={c.isPublishBusy}
            isResyncBusy={c.isResyncBusy}
            isToggleEnabledBusy={c.isToggleEnabledBusy}
            onConvertToOfficial={(id, name) => {
              void c.handleConvertToOfficial(id, name);
            }}
            onConvertToOnline={(id, name) => {
              void c.handleConvertToOnline(id, name);
            }}
            onDelete={c.handleDeleteClick}
            onDownload={(id, name) => {
              void c.handleDownload(id, name);
            }}
            onEdit={c.handleEdit}
            onExportForLocalEdit={(id, name) => {
              void c.handleExportForLocalEdit(id, name);
            }}
            onOpenDownloadDir={() => {
              void c.handleOpenDownloadDir();
            }}
            onPatchModelTags={c.patchModelTags}
            onPatchModes={c.patchModes}
            onPatchParamMap={c.patchParamMap}
            onPatchWorkflowIO={c.patchWorkflowIO}
            onPublishToOnline={(id, name) => {
              void c.handlePublishToOnline(id, name);
            }}
            onResync={(id, name) => {
              void c.handleResync(id, name);
            }}
            onToggleEnabled={(id, enabled) => c.handleToggleEnabled(id, enabled)}
            openedAtRef={detailOpenedAtRef}
            workflow={c.selectedRow}
          />
        </>
      )}
    </div>
  </ResizablePanel>
);
