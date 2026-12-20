"use client";
/* oxlint-disable max-lines -- 存量超长文件（400 行上限）：待拆件时移除本禁用，新文件仍受约束 */

// ── 「模型适配」**视图**（规范 §17.2 第③层：只渲染 + 上抛）。项目无关的配置面（此前是弹窗）：给每条远端模型 × 每种工坊模式配输入/输出适配器
//（统一输入清单见 lib/workshop/model-mode-contract.ts，产物按 outputField 提取）。只管**模型适配**（接口级）；模式级的「模式契约」是并列独立视图
//（`mode-contract/ModeContractView.tsx`），两处读写同一份注册表。（ISSUE #1423 改版：选中态走 `ui/select-chip`，根因与修法见其文件头。）
// ISSUE #3622 改版：① 模型清单收成左侧树形页签（图像 / 视频分组、已配的模型标「已配」），
// 与模式契约的 `ModeContractModeNav` 同一形态；② 同一时刻只显示一个模式的编辑卡，
// 模式 chip 即切换页签；③ 删除模式走二次确认。
// ISSUE #3631：端点路径整格撤出本页 —— 它是模型级配置，与模式无关，且已在
// 「设置 → 远程模型」的接口端点下拉配置过（#3656）；本页只管字段映射与产物提取。
// ISSUE #5401：左栏收成**一棵树**（模型 → 已选模式），「支持的工坊模式」不再是右栏
// 一排 chip —— 平铺 chip 把右栏顶掉一截、且与模型树各说各话；现在模型行下面直接挂它的
// 模式行，选中哪条就编辑哪条，注入与新建都落在这一处（点模式行 = 切到它的编辑卡）。

import React from "react";
import { useTRPCClient } from "~/trpc/react";
import { emitAppEvent } from "~/lib/app-events";

import { downloadJson } from "~/lib/browser-io";
import { readFileAsText } from "~/lib/file-io";
import { isRecord } from "~/lib/is-record";
import { textHandler } from "~/lib/form-props";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";

import { ALL_WORKFLOW_TYPES } from "~/lib/workflow/workflow-types";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { ReadErrorState } from "~/components/ui/read-error-state";
import { Input } from "~/components/ui/input";
import { WorkspaceFrame } from "~/components/studio/ViewContainer";
import { NativeSelect, NativeSelectOption } from "~/components/ui/native-select";
import { PageHeader } from "~/components/ui/page-header";
import { SectionLabel } from "~/components/ui/section-label";
import { DataLocationBadge } from "~/components/data-location/DataLocationBadge";
import { pageHeaderTitle } from "~/components/studio/NavItems";
import { useModelAdapters } from "./hooks/use-model-adapters";
import { SideNavShell } from "./SideNavShell";

/** 导入文件的两种形态：扁平 `Array<adapters>` 与 `{ models: [{ adapters }] }`。 */
function pickFirstAdapters(models: unknown): unknown {
  if (!Array.isArray(models)) {
    return null;
  }
  const first: unknown = models[0];
  return isRecord(first) ? first.adapters : null;
}

/** 模型筛选/排序下拉的取值走类型守卫收窄（`as` 会把任意串塞进联合类型）。 */
type ModelFilter = "all" | "unconfigured" | "official" | "cloud" | "override";

const MODEL_FILTERS: ReadonlyArray<ModelFilter> = [
  "all",
  "unconfigured",
  "official",
  "cloud",
  "override",
];

function toModelFilter(value: string): ModelFilter {
  return MODEL_FILTERS.find((f) => f === value) ?? "all";
}

type ModelSort = "name" | "modes" | "status";

function toModelSort(value: string): ModelSort {
  return value === "modes" || value === "status" ? value : "name";
}

/** 左栏模型树的分组（候选只有 image / video 两类；chat 不参与工坊生图视频）。 */
import { AdapterNav } from "./model-adapters/AdapterNav";
import { AdapterCard } from "./model-adapters/AdapterEditorPanels";
import {
  ModelAdapterActionBar,
  ModelAdapterOverlays,
  useAdapterValidation,
} from "./model-adapters/AdapterViewChrome";

/** 跳到「设置 → 远程模型」的一枚次级出口（error 与 empty 两档都挂同一个动作，§12.12）。 */
const RemoteModelSettingsButton = () => {
  return (
    <Button
      onClick={() => {
        emitAppEvent("workspace:navigate", { section: "llmRemote", view: "settings" });
      }}
      size="sm"
      variant="ghost"
    >
      去设置 → 远程模型
    </Button>
  );
};

/** 远端模型配置读取失败的整屏错误态（#6096）：抽出来让主函数保持在 400 行硬闸内。 */
const ModelAdaptersErrorState = ({ error, onRetry }: { error: string; onRetry: () => void }) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-40"
      onRetry={onRetry}
      secondary={<RemoteModelSettingsButton />}
      title="远端模型配置读取失败"
    />
  );
};

export const ModelAdaptersView = () => {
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

  /* 删除模式的二次确认（#3622）：左栏模式行的 ✕ 只记下「待删谁」，真删在确认弹窗里。 */
  const [pendingRemove, setPendingRemove] = React.useState<string | null>(null);
  /* 当前展示哪张适配卡（#3622：所有模式不再一条条堆叠，同一时刻只显示一个）。 */
  const [activeMode, setActiveMode] = React.useState<string | null>(null);
  /* #5772：模型树搜索与筛选。 */
  const [modelSearch, setModelSearch] = React.useState("");
  const [modelFilter, setModelFilter] = React.useState<ModelFilter>("all");
  const [modelSort, setModelSort] = React.useState<ModelSort>("name");
  /* #5767：保存为官方预制前展示 diff + 确认。 */
  const [pendingOfficial, setPendingOfficial] = React.useState(false);
  /* #5769：保存失败时把焦点移到错误摘要。 */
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

  const updateAdapter = (
    mode: string,
    updater: (a: (typeof draft)[number]) => (typeof draft)[number],
  ) => {
    setDraft((prev) => prev.map((a) => (a.mode === mode ? updater(a) : a)));
  };

  const { officialDiff, hasRowErrors, hasRequiredMissing } = useAdapterValidation(
    draft,
    savedBaseline,
    modeContracts,
  );

  /* #5766：导出 / 导入 / 复制 */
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
      const payload =
        scope === "all"
          ? { version: 1, models: [{ model: selectedModel, adapters: draft }] }
          : { version: 1, model: selectedModel, adapters: draft };
      const name =
        scope === "all"
          ? "model-adapters-all.json"
          : `model-adapters-${selectedModel || "model"}.json`;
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
          : Array.isArray(rec?.adapters)
            ? rec.adapters
            : Array.isArray(rec?.models)
              ? pickFirstAdapters(rec.models)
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
  return (
    <WorkspaceFrame className="bg-canvas text-ink">
      <div className="flex h-full min-h-0 flex-col">
        {/* 页头走 `ui/page-header`（规范 03 §3.10 / 16 §16.2.4.73）。屏名已经由页签给出，
            按 ISSUE #1693 那一档收：不传可见 `title`（屏名退成 `sr-only`，读屏仍按标题
            跳转），那句字段映射口径挂成悬浮「说明」—— 由顶栏标题右侧那颗问号承载
            （`viewHelp()`），页眉因此不占那一行。**不自绘关闭按钮**：「关」由页签承担。
            存放位置徽标（#3625）随页眉的 `extra` 进顶栏说明那侧。 */}
        <div className="px-4 sm:px-8">
          <PageHeader
            className="pt-4 pb-3 sm:pt-5"
            extra={<DataLocationBadge id="model-adapter" />}
            srTitle={pageHeaderTitle("model-adapters")}
          />
        </div>

        {/* 两栏分屏（与模式契约同一外壳，ISSUE #1870 同款）：左 = 模型树，右 = 当前模型
            的适配编辑区，两栏各自滚动。`min-h-0` 让两栏都能在自己的滚动条里收缩。 */}
        <div className="flex min-h-0 flex-1 gap-6 px-4 pb-5 sm:px-8">
          {/* 左栏：模型 → 模式 的导航树（自己的滚动条，不推正文）。
              外壳与模式契约屏同一份 `SideNavShell`（#6108）。 */}
          <SideNavShell
            heading={<SectionLabel>选择要配置的模型</SectionLabel>}
            label="选择要配置的模型"
          >
            {loading ? (
              /* 骨架屏（ISSUE #4749）：与模型树条目同形的占位条。 */
              <div aria-label="加载中" className="flex flex-col gap-2 pt-2" role="status">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton className="h-8 w-full rounded-lg" key={i} />
                ))}
              </div>
            ) : error !== null && candidates.length === 0 ? (
              <ModelAdaptersErrorState error={error} onRetry={retry} />
            ) : candidates.length === 0 ? (
              <div className="bg-subtle text-ink-muted mt-2 rounded-lg px-3 py-2 text-xs">
                <p>
                  还没有远端模型 —— 到「设置 → 远程模型」添加用途为 图像 / 视频 的远端条目后，
                  回来为它配置各模式的输入输出。
                </p>
                <Button
                  className="mt-2"
                  onClick={() => {
                    emitAppEvent("workspace:navigate", { section: "llmRemote", view: "settings" });
                  }}
                  size="xs"
                  variant="outline"
                >
                  去设置 → 远程模型
                </Button>
              </div>
            ) : (
              <>
                <div className="mb-2 flex flex-col gap-1.5">
                  <Input
                    aria-label="搜索模型"
                    className="h-8 text-xs"
                    onChange={textHandler(setModelSearch)}
                    placeholder="搜索模型 / 模式"
                    value={modelSearch}
                  />
                  <NativeSelect
                    aria-label="筛选模型"
                    className="w-full"
                    onChange={(e) => {
                      setModelFilter(toModelFilter(e.target.value));
                    }}
                    size="sm"
                    value={modelFilter}
                  >
                    <NativeSelectOption value="all">全部模型</NativeSelectOption>
                    <NativeSelectOption value="unconfigured">只看未配置</NativeSelectOption>
                    <NativeSelectOption value="official">只看官方</NativeSelectOption>
                    <NativeSelectOption value="cloud">只看云端</NativeSelectOption>
                    <NativeSelectOption value="override">只看本机覆盖</NativeSelectOption>
                  </NativeSelect>
                  <NativeSelect
                    aria-label="排序模型"
                    className="w-full"
                    onChange={(e) => {
                      setModelSort(toModelSort(e.target.value));
                    }}
                    size="sm"
                    value={modelSort}
                  >
                    <NativeSelectOption value="name">按名称</NativeSelectOption>
                    <NativeSelectOption value="modes">按模式数</NativeSelectOption>
                    <NativeSelectOption value="status">按配置状态</NativeSelectOption>
                  </NativeSelect>
                </div>
                <AdapterNav
                  activeMode={activeMode}
                  activeModel={selectedModel}
                  candidates={candidates}
                  draft={draft}
                  modelFilter={modelFilter}
                  modelSearch={modelSearch}
                  modelSort={modelSort}
                  onAddMode={addMode}
                  onRemoveMode={(mode) => {
                    setPendingRemove(mode);
                  }}
                  onSelectMode={setActiveMode}
                  onSelectModel={selectModel}
                  sourceOf={(name) => summaryByName.get(name)}
                />
              </>
            )}
          </SideNavShell>

          {/* 右栏：当前模型的适配编辑区（自己的滚动条）。 */}
          <div className="custom-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto pb-6">
            {selectedModel === "" ? (
              <p className="text-ink-soft pt-2 text-sm">
                从左侧选一条模型，为它的各模式配字段映射。
              </p>
            ) : (
              <>
                {/* 端点路径不在这页（#3631）：它是模型级配置，与模式无关，且已在
                    「设置 → 远程模型」的接口端点下拉配置过 —— 这里只管字段映射。 */}

                {/* 「支持的工坊模式」不再在这一栏（ISSUE #5401）：模式行挂在左栏
                    模型树下，这一栏整块留给当前模式的编辑卡。 */}
                {/* 当前模式的适配编辑卡：同一时刻只渲染一份（#3622）。 */}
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

                {message && (
                  <div
                    aria-live={message.kind === "ok" ? "polite" : "assertive"}
                    className={`mt-4 flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
                      message.kind === "ok"
                        ? "bg-success/10 text-success-strong"
                        : "bg-destructive/10 text-destructive"
                    }`}
                    ref={messageRef}
                    role={message.kind === "ok" ? "status" : "alert"}
                    tabIndex={-1}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">
                        {message.kind === "ok" ? "成功：" : "失败："}
                      </span>
                      {message.text}
                    </span>
                    {message.kind === "err" && (
                      <Button
                        className="shrink-0 px-2 py-1 text-xs"
                        onClick={() => {
                          void save();
                        }}
                        size="xs"
                        variant="outline"
                      >
                        重试保存
                      </Button>
                    )}
                  </div>
                )}
                {/* 保存这一行跟着上面那段映射表单一起出现（同一判据 `selectedModel`）：
                    没选模型时右栏只有引导语，这一颗就成了一条悬在空白里的禁用件。
                    主 CTA 档（h-auto px-4 py-2），与全站其余实心按钮同形。
                    「还原默认」（ISSUE #3741）回到服务端当前存档，与保存并列。 */}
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
      <ModelAdapterOverlays
        activeModeSetter={setActiveMode}
        availableModes={availableModes}
        cancelPending={cancelPending}
        candidates={candidates}
        copyBusy={copyBusy}
        copyOpen={copyOpen}
        copyReport={copyReport}
        copyTargetModels={copyTargetModels}
        copyTargetModes={copyTargetModes}
        current={current}
        discardPending={discardPending}
        draft={draft}
        importDiff={importDiff}
        importError={importError}
        importOpen={importOpen}
        officialDiff={officialDiff}
        officialSaving={officialSaving}
        pendingAction={pendingAction}
        pendingOfficial={pendingOfficial}
        pendingRemove={pendingRemove}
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
