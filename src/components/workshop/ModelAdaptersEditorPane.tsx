"use client";

import type { RefObject } from "react";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { useTRPCClient } from "~/trpc/react";
import type { useModelAdapters } from "./hooks/use-model-adapters";
import { ModelAdaptersMessageBlock } from "./ModelAdaptersMessageBlock";
import { ModelAdaptersArchiveErrorState } from "./ModelAdaptersViewParts";
import { AdapterCard } from "./model-adapters/AdapterEditorPanels";
import { ModelAdapterActionBar } from "./model-adapters/AdapterViewChrome";

type EditorActionBarProps = {
  blocked: boolean;
  current: RemoteModeAdapter | null;
  dirty: boolean;
  exportJson: (scope: "current" | "all") => void;
  handleImportFile: (file: File) => Promise<void>;
  hasRequiredMissing: boolean;
  hasRowErrors: boolean;
  importInputRef: RefObject<HTMLInputElement | null>;
  officialEditable: boolean;
  officialSaving: boolean;
  reset: () => void;
  save: () => Promise<boolean>;
  saving: boolean;
  selectedModel: string;
  setCopyOpen: (value: boolean) => void;
  setPendingOfficial: (value: boolean) => void;
};

type ModelAdaptersEditorPaneProps = {
  actionBar: EditorActionBarProps;
  adaptersError: string | null;
  adaptersLoading: boolean;
  message: ReturnType<typeof useModelAdapters>["message"];
  messageRef: RefObject<HTMLDivElement | null>;
  modeContracts: ReturnType<typeof useModelAdapters>["modeContracts"];
  retry: () => void;
  saveOfficial: () => Promise<void>;
  trpcClient: ReturnType<typeof useTRPCClient>;
  updateAdapter: (mode: string, updater: (adapter: RemoteModeAdapter) => RemoteModeAdapter) => void;
};

export const ModelAdaptersEditorPane = ({
  actionBar,
  adaptersError,
  adaptersLoading,
  message,
  messageRef,
  modeContracts,
  retry,
  saveOfficial,
  trpcClient,
  updateAdapter,
}: ModelAdaptersEditorPaneProps) => {
  const {
    blocked,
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
  } = actionBar;
  return (
    <>
      {adaptersError === null ? (
        adaptersLoading ? (
          <p className="text-ink-soft pt-2 text-sm" role="status">
            适配存档读取中…
          </p>
        ) : current === null ? (
          <p className="text-ink-soft mt-4 text-sm">
            还没有配置任何模式 —— 在左侧这条模型下点「添加模式」， 为它配第一个模式的字段映射。
          </p>
        ) : (
          <AdapterCard
            adapter={current}
            contract={
              effectiveModeContract(current.mode, modeContracts.contracts, modeContracts.configured)
                .contract
            }
            dirty={dirty}
            key={`${selectedModel}::${current.mode}`}
            modelName={selectedModel}
            onChange={(updater) => {
              updateAdapter(current.mode, updater);
            }}
            onPreview={() =>
              trpcClient.llm.workshopAdaptersPreview.mutate({
                model: selectedModel,
                mode: current.mode,
              })
            }
            onTest={() =>
              trpcClient.llm.workshopAdaptersTest.mutate({
                model: selectedModel,
                mode: current.mode,
              })
            }
          />
        )
      ) : (
        <ModelAdaptersArchiveErrorState error={adaptersError} onRetry={retry} />
      )}

      <ModelAdaptersMessageBlock
        message={message}
        messageRef={messageRef}
        save={save}
        saveOfficial={saveOfficial}
      />

      <ModelAdapterActionBar
        blocked={blocked}
        current={current}
        dirty={dirty}
        exportJson={exportJson}
        handleImportFile={handleImportFile}
        hasRequiredMissing={hasRequiredMissing}
        hasRowErrors={hasRowErrors}
        importInputRef={importInputRef}
        officialEditable={officialEditable}
        officialSaving={officialSaving}
        reset={reset}
        save={save}
        saving={saving}
        selectedModel={selectedModel}
        setCopyOpen={setCopyOpen}
        setPendingOfficial={setPendingOfficial}
      />
    </>
  );
};
