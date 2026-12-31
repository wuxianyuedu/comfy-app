"use client";

import { Button } from "~/components/ui/button";
import { DeleteWorkflowModal } from "../panels/DeleteWorkflowModal";
import { WorkflowImportPanel } from "../workflow/WorkflowImportPanel";
import { AnimeWorkflowPackPanel } from "./sections/AnimeWorkflowPackPanel";
import { LocalConflictDialog } from "./sections/LocalConflictDialog";
import { OnlineCopyConfirmDialog } from "./sections/OnlineCopyConfirmDialog";
import { WorkflowLibraryHeader } from "./WorkflowLibraryHeader";
import type { WorkflowLibraryController } from "./hooks/use-workflow-library";

export const WorkflowLibraryChrome = ({ c }: { c: WorkflowLibraryController }) => (
  <>
    <WorkflowLibraryHeader
      modelFilter={c.modelFilter}
      modelTags={c.modelTags}
      onManageModels={() => {
        c.setShowModelManager(true);
      }}
      onModelFilterChange={c.setModelFilter}
      onSortByChange={c.setSortBy}
      onSortDirToggle={() => {
        c.setSortDir(c.sortDir === "asc" ? "desc" : "asc");
      }}
      onSourceFiltersChange={c.setSourceFilters}
      onToggleAnimePack={c.toggleAnimePack}
      onToggleImport={c.toggleImport}
      onTypeFiltersChange={c.setTypeFilters}
      sortBy={c.sortBy}
      sortDir={c.sortDir}
      sourceCounts={c.sourceCounts}
      sourceFilters={c.sourceFilters}
      typeCounts={c.typeCounts}
      typeFilters={c.typeFilters}
    />

    {c.showAnimePack && <AnimeWorkflowPackPanel />}

    {c.showImport && (
      <WorkflowImportPanel
        onClose={c.closeImport}
        onImport={c.importState.handleImport}
        state={c.importState}
      />
    )}

    <DeleteWorkflowModal
      deleting={c.deleting}
      onCancel={c.cancelDelete}
      onConfirm={(id) => {
        void c.confirmDelete(id);
      }}
      pendingDelete={c.pendingDelete}
    />

    {c.conflictDialog !== null && (
      <LocalConflictDialog
        conflicts={c.conflictDialog.conflicts}
        name={c.conflictDialog.name}
        onCancel={c.closeConflict}
        onOverwrite={() => {
          void c.resolveConflict("overwrite");
        }}
        onRename={() => {
          void c.resolveConflict("rename");
        }}
        open
      />
    )}
    <OnlineCopyConfirmDialog
      onCancel={c.closeOnlineCopyConfirm}
      onCreateNew={() => {
        void c.resolveOnlineCopyConfirm("create-new");
      }}
      onOverwrite={() => {
        void c.resolveOnlineCopyConfirm("overwrite");
      }}
      open={c.onlineCopyConfirm !== null}
      state={c.onlineCopyConfirm}
    />

    {c.actionError !== null && c.actionError !== "" && (
      <div
        className="border-destructive/25 bg-destructive/8 text-destructive flex items-start gap-2 border-b px-5 py-2.5 text-xs"
        role="alert"
      >
        <span className="font-semibold">⚠</span>
        <span className="min-w-0 flex-1">{c.actionError}</span>
        <Button className="shrink-0 rounded-md px-2" onClick={c.refresh} size="xs" variant="danger">
          重试
        </Button>
      </div>
    )}

    {c.loadError !== null &&
      c.loadError !== "" &&
      (c.actionError === null || c.actionError === "") && (
        <div
          className="border-warning/25 bg-warning/8 text-warning-strong flex items-start gap-2 border-b px-5 py-2.5 text-xs"
          role="alert"
        >
          <span className="font-semibold">⚠</span>
          <span className="min-w-0 flex-1">{c.loadError}</span>
          <Button
            className="shrink-0 rounded-md px-2"
            onClick={c.refresh}
            size="xs"
            variant="warning"
          >
            重试
          </Button>
        </div>
      )}
  </>
);
