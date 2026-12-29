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
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";
import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { WorkspaceFrame } from "~/components/studio/shell/ViewContainer";
import { PageHeader } from "~/components/ui/page-header";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { pageHeaderTitle } from "~/components/studio/panels/NavItems";
import { useModelAdapters } from "./hooks/use-model-adapters";
import { ModelAdaptersMessageBlock, ModelAdaptersSideNav } from "./ModelAdaptersViewSections";
import { AdapterCard } from "./model-adapters/AdapterEditorPanels";
import {
  ModelAdapterActionBar,
  ModelAdapterOverlays,
  useAdapterValidation,
} from "./model-adapters/AdapterViewChrome";
import {
  adapterExportPayload,
  makeAdapterUpdater,
  pickFirstAdapters,
  type ModelFilter,
  type ModelSort,
} from "./ModelAdaptersViewParts";

function useModelAdaptersScreen() {
  const {
    addMode,
    cancelPending,
    candidates,
    dirty,
    discardPending,
    draft,
    error,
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

  /* 删除模式的二次确认（相关记录）：左栏模式行的 ✕ 只记下「待删谁」，真删在确认弹窗里。 */
  const [pendingRemove, setPendingRemove] = React.useState<string | null>(null);
  /* 当前展示哪张适配卡（相关记录：所有模式不再一条条堆叠，同一时刻只显示一个）。 */
  const [activeMode, setActiveMode] = React.useState<string | null>(null);
  /* 相关记录：模型树搜索与筛选。 */
  const [modelSearch, setModelSearch] = React.useState("");
  const [modelFilter, setModelFilter] = React.useState<ModelFilter>("all");
  const [modelSort, setModelSort] = React.useState<ModelSort>("name");
  /* 相关记录：保存为官方预制前展示 diff + 确认。 */
  const [pendingOfficial, setPendingOfficial] = React.useState(false);
  /* 相关记录：保存失败时把焦点移到错误摘要。 */
  const messageRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (message?.kind === "err") {
      messageRef.current?.focus();
    }
  }, [message]);

  const summaryByName = React.useMemo(() => new Map(summary.map((s) => [s.name, s])), [summary]);
  const availableModes = React.useMemo(() => ALL_WORKFLOW_TYPES.filter((t) => t.isGenerative), []);

  /* 未点选模式行时回落第一份草稿（新选模型 / 删掉激活模式后都有得看）。 */
  const current = draft.find((a) => a.mode === activeMode) ?? draft[0] ?? null;

  const updateAdapter = makeAdapterUpdater(setDraft);

  const { officialDiff, hasRowErrors, hasRequiredMissing } = useAdapterValidation(
    draft,
    savedBaseline,
    modeContracts,
  );

  /* 相关记录：导出 / 导入 / 复制 */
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
        setImportError(null);
        setImportDiff({
          added: next.filter((a) => !baseByMode.has(a.mode)).map((a) => a.mode),
          changed: next
            .filter((a) => {
              const b = baseByMode.get(a.mode);
              return b ? JSON.stringify(b) !== JSON.stringify(a) : false;
            })
            .map((a) => a.mode),
          fileName: file.name,
          next,
          removed: draft.filter((a) => !nextByMode.has(a.mode)).map((a) => a.mode),
        });
        setImportOpen(true);
      } catch (error_) {
        setImportError(error_ instanceof Error ? error_.message : "导入失败");
        setImportDiff(null);
        setImportOpen(true);
      }
    },
    [draft],
  );
  return {
    activeMode,
    addMode,
    availableModes,
    candidates,
    cancelPending,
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

const ModelAdapterOverlaysSection = (props: {
  view: ReturnType<typeof useModelAdaptersScreen>;
}) => {
  const { setActiveMode, ...rest } = props.view;
  return <ModelAdapterOverlays {...rest} activeModeSetter={setActiveMode} />;
};

export const ModelAdaptersView = () => {
  const view = useModelAdaptersScreen();
  const {
    activeMode,
    addMode,
    candidates,
    current,
    dirty,
    draft,
    error,
    exportJson,
    handleImportFile,
    hasRequiredMissing,
    hasRowErrors,
    importInputRef,
    loading,
    message,
    messageRef,
    modeContracts,
    modelFilter,
    modelSearch,
    modelSort,
    officialEditable,
    officialSaving,
    reset,
    retry,
    save,
    saving,
    selectedModel,
    selectModel,
    setActiveMode,
    setCopyOpen,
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
        {/* 页头走 `ui/page-header`（规范 03 §3.10 / 16 §16.2.4.73）。屏名已经由页签给出，
            按 相关记录 那一档收：不传可见 `title`（屏名退成 `sr-only`，读屏仍按标题
            跳转），那句字段映射口径挂成悬浮「说明」—— 由顶栏标题右侧那颗问号承载
            （`viewHelp()`），页眉因此不占那一行。**不自绘关闭按钮**：「关」由页签承担。
            存放位置徽标（相关记录）随页眉的 `extra` 进顶栏说明那侧。 */}
        <div className="px-4 sm:px-8">
          <PageHeader
            className="pt-4 pb-3 sm:pt-5"
            extra={<DataLocationBadge id="model-adapter" />}
            srTitle={pageHeaderTitle("model-adapters")}
          />
        </div>

        {/* 两栏分屏（与模式契约同一外壳，相关记录 同款）：左 = 模型树，右 = 当前模型
            的适配编辑区，两栏各自滚动。`min-h-0` 让两栏都能在自己的滚动条里收缩。 */}
        <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
          {/* 左栏：模型 → 模式 的导航树（自己的滚动条，不推正文）。
              外壳与模式契约屏同一份 `SideNavShell`（相关记录）。 */}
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

          {/* 右栏：当前模型的适配编辑区（自己的滚动条）。 */}
          <div className="custom-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pb-6">
            {selectedModel === "" ? (
              <p className="text-ink-soft pt-2 text-sm">
                从左侧选一条模型，为它的各模式配字段映射。
              </p>
            ) : (
              <>
                {/* 端点路径不在这页（相关记录）：它是模型级配置，与模式无关，且已在
                    「设置 → 远程模型」的接口端点下拉配置过 —— 这里只管字段映射。 */}

                {/* 「支持的工坊模式」不再在这一栏（相关记录）：模式行挂在左栏
                    模型树下，这一栏整块留给当前模式的编辑卡。 */}
                {/* 当前模式的适配编辑卡：同一时刻只渲染一份（相关记录）。 */}
                {current === null ? (
                  <p className="text-ink-soft mt-4 text-sm">
                    还没有配置任何模式 —— 在左侧这条模型下点「添加模式」，
                    为它配第一个模式的字段映射。
                  </p>
                ) : (
                  <AdapterCard
                    adapter={current}
                    contract={
                      effectiveModeContract(
                        current.mode,
                        modeContracts.contracts,
                        modeContracts.configured,
                      ).contract
                    }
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
                )}

                <ModelAdaptersMessageBlock message={message} messageRef={messageRef} save={save} />

                {/* 保存这一行跟着上面那段映射表单一起出现（同一判据 `selectedModel`）：
                    没选模型时右栏只有引导语，这一颗就成了一条悬在空白里的禁用件。
                    主 CTA 档（h-auto px-4 py-2），与全站其余实心按钮同形。
                    「还原默认」（相关记录）回到服务端当前存档，与保存并列。 */}
                <ModelAdapterActionBar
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
            )}
          </div>
        </div>
      </div>
      <ModelAdapterOverlaysSection view={view} />
    </WorkspaceFrame>
  );
};
