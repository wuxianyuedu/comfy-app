"use client";

import React from "react";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { WorkspaceFrame } from "~/components/studio/shell/ViewContainer";
import { PageHeader } from "~/components/ui/page-header";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { useModelAdaptersView } from "./hooks/use-model-adapters-view";
import { ModelAdaptersEditorPane } from "./ModelAdaptersEditorPane";
import { ModelAdaptersSideNav } from "./ModelAdaptersViewSections";
import { ModelAdapterOverlays } from "./model-adapters/AdapterViewChrome";

export const ModelAdaptersView = () => {
  const view = useModelAdaptersView();
  const activeKind = view.candidates.find((c) => c.name === view.selectedModel)?.kind ?? null;
  const availableModes = React.useMemo(
    () =>
      ALL_WORKFLOW_TYPES.filter(
        (t) => t.isGenerative && (activeKind === null || t.category === activeKind),
      ),
    [activeKind],
  );
  const {
    activeMode,
    adaptersError,
    adaptersLoading,
    addMode,
    cancelPending,
    cachedDirtyModels,
    candidates,
    copyBusy,
    copyOpen,
    copyReport,
    copyTargetModels,
    copyTargetModes,
    current,
    dirty,
    discardPending,
    draft,
    error,
    exportJson,
    handleImportFile,
    hasRequiredMissing,
    hasRowErrors,
    importDiff,
    importError,
    importInputRef,
    importOpen,
    invalidateAdapters,
    loading,
    message,
    messageRef,
    modeContracts,
    modelFilter,
    modelSearch,
    modelSort,
    officialDiff,
    officialEditable,
    officialSaving,
    pendingAction,
    pendingOfficial,
    pendingRemove,
    reset,
    retry,
    save,
    saveOfficial,
    savePending,
    savedBaseline,
    saving,
    selectedModel,
    selectModel,
    setActiveMode,
    setCopyBusy,
    setCopyOpen,
    setCopyReport,
    setCopyTargetModels,
    setCopyTargetModes,
    setDraft,
    setImportDiff,
    setImportError,
    setImportOpen,
    setModelFilter,
    setModelSearch,
    setModelSort,
    setPendingOfficial,
    setPendingRemove,
    summaryByName,
    trpcClient,
    updateAdapter,
  } = view;

  return (
    <WorkspaceFrame className="bg-canvas text-ink">
      <div className="flex h-full min-h-0 flex-col">
        <div className="px-4 sm:px-8">
          <PageHeader
            className="pt-4 pb-3 sm:pt-5"
            extra={<DataLocationBadge id="model-adapter" />}
            srTitle={pageHeaderTitle("model-adapters")}
          />
        </div>

        <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
          <ModelAdaptersSideNav
            activeMode={activeMode}
            addMode={addMode}
            candidates={candidates}
            draft={draft}
            error={error}
            loading={loading}
            modelFilter={modelFilter}
            modelSearch={modelSearch}
            modelSort={modelSort}
            onSelectMode={setActiveMode}
            retry={retry}
            selectedModel={selectedModel}
            selectModel={selectModel}
            setModelFilter={setModelFilter}
            setModelSearch={setModelSearch}
            setModelSort={setModelSort}
            setPendingRemove={setPendingRemove}
            summaryByName={summaryByName}
          />

          <div className="custom-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pb-6">
            {selectedModel === "" ? (
              <p className="text-ink-soft pt-2 text-sm">
                从左侧选一条模型，为它的各模式配字段映射。
              </p>
            ) : (
              <ModelAdaptersEditorPane
                actionBar={{
                  blocked: adaptersError !== null || adaptersLoading,
                  current,
                  dirty,
                  exportJson,
                  handleImportFile,
                  hasRequiredMissing,
                  hasRowErrors,
                  importInputRef,
                  officialEditable,
                  officialSaving,
                  reset,
                  save,
                  saving,
                  selectedModel,
                  setCopyOpen,
                  setPendingOfficial,
                }}
                adaptersError={adaptersError}
                adaptersLoading={adaptersLoading}
                message={message}
                messageRef={messageRef}
                modeContracts={modeContracts}
                retry={retry}
                saveOfficial={saveOfficial}
                trpcClient={trpcClient}
                updateAdapter={updateAdapter}
              />
            )}
          </div>
        </div>
      </div>
      <ModelAdapterOverlays
        activeModeSetter={setActiveMode}
        availableModes={availableModes}
        cachedDirtyModels={cachedDirtyModels}
        cancelPending={cancelPending}
        candidates={candidates}
        copyBusy={copyBusy}
        copyOpen={copyOpen}
        copyReport={copyReport}
        copyTargetModels={copyTargetModels}
        copyTargetModes={copyTargetModes}
        current={current}
        dirty={dirty}
        discardPending={discardPending}
        draft={draft}
        importDiff={importDiff}
        importError={importError}
        importOpen={importOpen}
        invalidateAdapters={invalidateAdapters}
        officialDiff={officialDiff}
        officialSaving={officialSaving}
        pendingAction={pendingAction}
        pendingOfficial={pendingOfficial}
        pendingRemove={pendingRemove}
        savedBaseline={savedBaseline}
        saveOfficial={saveOfficial}
        savePending={savePending}
        saving={saving}
        selectedModel={selectedModel}
        setCopyBusy={setCopyBusy}
        setCopyOpen={setCopyOpen}
        setCopyReport={setCopyReport}
        setCopyTargetModels={setCopyTargetModels}
        setCopyTargetModes={setCopyTargetModes}
        setDraft={setDraft}
        setImportDiff={setImportDiff}
        setImportError={setImportError}
        setImportOpen={setImportOpen}
        setPendingOfficial={setPendingOfficial}
        setPendingRemove={setPendingRemove}
        trpcClient={trpcClient}
      />
    </WorkspaceFrame>
  );
};
