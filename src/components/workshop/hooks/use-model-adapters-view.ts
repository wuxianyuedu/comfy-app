"use client";

import React from "react";
import { useTRPCClient } from "~/trpc/react";
import { downloadJson } from "~/lib/browser-io";
import { readFileAsText } from "~/lib/file-io";
import { isRecord } from "~/lib/is-record";
import {
  parseRemoteModeAdapters,
  type RemoteModeAdapter,
} from "~/lib/workshop/remote-model-adapter";
import { useModelAdapters } from "./use-model-adapters";
import { useAdapterValidation } from "../model-adapters/AdapterViewChrome";
import {
  adapterExportPayload,
  makeAdapterUpdater,
  pickFirstAdapters,
  type ModelFilter,
  type ModelSort,
} from "../ModelAdaptersViewParts";

function resolveActiveMode(
  activeMode: string | null,
  draft: Array<RemoteModeAdapter>,
): string | null {
  return activeMode !== null && draft.some((a) => a.mode === activeMode)
    ? activeMode
    : (draft[0]?.mode ?? null);
}

/** 模型适配视图的局部状态与导入导出 / 校验胶水（主组件只负责布局）。 */
export function useModelAdaptersView() {
  const {
    adaptersError,
    adaptersLoading,
    addMode,
    cancelPending,
    cachedDirtyModels,
    candidates,
    dirty,
    discardPending,
    draft,
    error,
    invalidateAdapters,
    loading,
    message,
    modeContracts,
    officialEditable,
    officialSaving,
    pendingAction,
    reset,
    retry,
    save,
    saveOfficial,
    savePending,
    savedBaseline,
    saving,
    selectedModel,
    selectModel,
    setDraft,
    summary,
  } = useModelAdapters();
  const trpcClient = useTRPCClient();
  const [pendingRemove, setPendingRemove] = React.useState<string | null>(null);
  const [activeMode, setActiveMode] = React.useState<string | null>(null);
  const [modelSearch, setModelSearch] = React.useState("");
  const [modelFilter, setModelFilter] = React.useState<ModelFilter>("all");
  const [modelSort, setModelSort] = React.useState<ModelSort>("name");
  const [pendingOfficial, setPendingOfficial] = React.useState(false);
  const messageRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (message?.kind === "err") {
      messageRef.current?.focus();
    }
  }, [message]);

  const summaryByName = React.useMemo(() => new Map(summary.map((s) => [s.name, s])), [summary]);
  const effectiveActiveMode = resolveActiveMode(activeMode, draft);
  const current = draft.find((a) => a.mode === effectiveActiveMode) ?? draft[0] ?? null;
  const updateAdapter = makeAdapterUpdater(setDraft);
  const { officialDiff, hasRowErrors, hasRequiredMissing } = useAdapterValidation(
    draft,
    savedBaseline,
    modeContracts,
  );

  const [copyOpen, setCopyOpen] = React.useState(false);
  const [copyTargetModes, setCopyTargetModes] = React.useState<Array<string>>([]);
  const [copyTargetModels, setCopyTargetModels] = React.useState<Array<string>>([]);
  const [copyBusy, setCopyBusy] = React.useState(false);
  const [copyReport, setCopyReport] = React.useState<string | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);
  const [importError, setImportError] = React.useState<string | null>(null);
  const [importDiff, setImportDiff] = React.useState<{
    added: Array<string>;
    changed: Array<string>;
    fileName: string;
    next: Array<RemoteModeAdapter>;
    removed: Array<string>;
  } | null>(null);
  const importInputRef = React.useRef<HTMLInputElement | null>(null);

  const exportJson = React.useCallback(
    (scope: "current" | "all") => {
      const { payload, name } = adapterExportPayload(scope, selectedModel, draft);
      downloadJson(payload, name);
    },
    [draft, selectedModel],
  );

  const handleImportFile = React.useCallback(
    async (file: File) => {
      try {
        const text = await readFileAsText(file);
        const parsed = JSON.parse(text) as unknown;
        const rec = isRecord(parsed) ? parsed : null;
        const rawAdapters = Array.isArray(parsed)
          ? parsed
          : Array.isArray(rec?.["adapters"])
            ? rec["adapters"]
            : Array.isArray(rec?.["models"])
              ? pickFirstAdapters(rec["models"])
              : null;
        const next = parseRemoteModeAdapters(rawAdapters);
        const baseByMode = new Map(draft.map((a) => [a.mode, a]));
        const nextByMode = new Map(next.map((a) => [a.mode, a]));
        const added: Array<string> = [];
        const changed: Array<string> = [];
        for (const adapter of next) {
          const base = baseByMode.get(adapter.mode);
          if (base === undefined) {
            added.push(adapter.mode);
          } else if (JSON.stringify(base) !== JSON.stringify(adapter)) {
            changed.push(adapter.mode);
          }
        }
        const removed: Array<string> = [];
        for (const adapter of draft) {
          if (!nextByMode.has(adapter.mode)) {
            removed.push(adapter.mode);
          }
        }
        setImportError(null);
        setImportDiff({
          added,
          changed,
          fileName: file.name,
          next,
          removed,
        });
        setImportOpen(true);
      } catch (error_) {
        /* catch-ignore: 解析失败转成可读导入错误提示，由界面展示给用户 */
        setImportError(error_ instanceof Error ? error_.message : "导入失败");
        setImportDiff(null);
        setImportOpen(true);
      }
    },
    [draft],
  );

  return {
    activeMode: effectiveActiveMode,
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
  };
}
