"use client";

import { useMemo } from "react";

import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import {
  parseRemoteModeAdapters,
  type RemoteModeAdapter,
} from "~/lib/workshop/remote-model-adapter";
import { effectiveModeContract } from "~/components/workshop/mode-contract/mode-contract-config";
import type { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import { expandContractInputs } from "~/lib/workshop/model-mode-contract";
import type { useTRPCClient } from "~/trpc/react";
import { hasConstantErrors, hasAdapterRowErrors, modeLabel } from "./AdapterMappingRows";

export function useAdapterValidation(
  draft: Array<RemoteModeAdapter>,
  savedBaseline: Array<RemoteModeAdapter>,
  modeContracts: ReturnType<typeof useModeContracts>,
) {
  const officialDiff = useMemo(() => {
    const baseByMode = new Map(savedBaseline.map((a) => [a.mode, a]));
    const draftByMode = new Map(draft.map((a) => [a.mode, a]));
    return {
      added: draft.filter((a) => !baseByMode.has(a.mode)).map((a) => a.mode),
      changed: draft
        .filter((a) => {
          const base = baseByMode.get(a.mode);
          return base ? JSON.stringify(base) !== JSON.stringify(a) : false;
        })
        .map((a) => a.mode),
      removed: savedBaseline.filter((a) => !draftByMode.has(a.mode)).map((a) => a.mode),
    };
  }, [draft, savedBaseline]);
  const hasRowErrors = useMemo(
    () => draft.some((a) => hasAdapterRowErrors(a) || hasConstantErrors(a)),
    [draft],
  );
  const hasRequiredMissing = useMemo(
    () =>
      draft.some((a) => {
        const c = effectiveModeContract(
          a.mode,
          modeContracts.contracts,
          modeContracts.configured,
        ).contract;
        return expandContractInputs(c).some(
          (e) =>
            e.required &&
            e.types.length > 0 &&
            !e.types.some((t) => a.inputs.some((r) => r.type === t)),
        );
      }),
    [draft, modeContracts],
  );
  return { officialDiff, hasRowErrors, hasRequiredMissing };
}

export const ModelAdapterActionBar = (props: {
  current: RemoteModeAdapter | null;
  dirty: boolean;
  exportJson: (scope: "current" | "all") => void;
  handleImportFile: (file: File) => Promise<void>;
  hasRequiredMissing: boolean;
  hasRowErrors: boolean;
  importInputRef: React.RefObject<HTMLInputElement | null>;
  officialEditable: boolean;
  officialSaving: boolean;
  reset: () => void;
  save: () => Promise<boolean>;
  saving: boolean;
  selectedModel: string;
  setCopyOpen: (v: boolean) => void;
  setPendingOfficial: (v: boolean) => void;
}) => {
  const {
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
  } = props;
  return (
    <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
      {dirty && (
        <span className="text-warning-strong mr-auto text-xs font-medium">有未保存改动</span>
      )}
      <input
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            void handleImportFile(f);
          }
          e.currentTarget.value = "";
        }}
        ref={importInputRef}
        type="file"
      />
      <Button
        className="h-auto px-4 py-2"
        disabled={!selectedModel}
        onClick={() => {
          exportJson("current");
        }}
        variant="outline"
      >
        导出 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={!selectedModel}
        onClick={() => importInputRef.current?.click()}
        variant="outline"
      >
        导入 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={!current}
        onClick={() => {
          setCopyOpen(true);
        }}
        variant="outline"
      >
        复制到…
      </Button>
      {/* 保存为官方预制（ISSUE #5401/#5767）：开发期把当前草稿写进入库基线，
                      与「保存适配器」（落 DB = 云端用户存档）并列成两档。正式包里
                      没有源码基线，服务端按 isDevCheckout 藏起这颗按钮 —— 藏与写
                      同一条判据，不会出现「按钮在、点了却报错」。 */}
      {officialEditable && (
        <Button
          className="h-auto px-4 py-2"
          disabled={officialSaving || saving}
          onClick={() => {
            setPendingOfficial(true);
          }}
          variant="outline"
        >
          {officialSaving ? "写入中…" : "保存为官方预制"}
        </Button>
      )}
      <Button
        className="h-auto px-4 py-2"
        disabled={saving || !dirty}
        onClick={() => {
          reset();
        }}
        variant="outline"
      >
        还原默认
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={saving || !dirty || hasRowErrors || hasRequiredMissing}
        onClick={() => {
          void save();
        }}
        variant="primary-solid"
      >
        {saving ? "保存中…" : "保存适配器"}
      </Button>
    </div>
  );
};

export const ModelAdapterOverlays = (props: {
  activeModeSetter: (m: string | null) => void;
  availableModes: Array<{ code: string; label: string }>;
  cancelPending: () => void;
  candidates: Array<{ name: string }>;
  copyBusy: boolean;
  copyOpen: boolean;
  copyReport: string | null;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter | null;
  discardPending: () => void;
  draft: Array<RemoteModeAdapter>;
  importDiff: {
    added: Array<string>;
    changed: Array<string>;
    fileName: string;
    next: Array<RemoteModeAdapter>;
    removed: Array<string>;
  } | null;
  importError: string | null;
  importOpen: boolean;
  officialDiff: { added: Array<string>; changed: Array<string>; removed: Array<string> };
  officialSaving: boolean;
  pendingAction: { kind: "switch"; name: string } | { kind: "reset" } | null;
  pendingOfficial: boolean;
  pendingRemove: string | null;
  saveOfficial: () => Promise<void>;
  savePending: () => Promise<void>;
  saving: boolean;
  selectedModel: string;
  setCopyBusy: (v: boolean) => void;
  setCopyOpen: (v: boolean) => void;
  setCopyReport: (v: string | null) => void;
  setCopyTargetModels: React.Dispatch<React.SetStateAction<Array<string>>>;
  setCopyTargetModes: React.Dispatch<React.SetStateAction<Array<string>>>;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setImportDiff: (
    v: {
      added: Array<string>;
      changed: Array<string>;
      fileName: string;
      next: Array<RemoteModeAdapter>;
      removed: Array<string>;
    } | null,
  ) => void;
  setImportError: (v: string | null) => void;
  setImportOpen: (v: boolean) => void;
  setPendingOfficial: (v: boolean) => void;
  setPendingRemove: (v: string | null) => void;
  trpcClient: ReturnType<typeof useTRPCClient>;
}) => {
  const {
    activeModeSetter: setActiveMode,
    availableModes,
    cancelPending,
    candidates,
    copyBusy,
    copyOpen,
    copyReport,
    copyTargetModes,
    copyTargetModels,
    current,
    discardPending,
    draft,
    importDiff,
    importError,
    importOpen,
    officialDiff,
    officialSaving,
    pendingAction,
    pendingOfficial,
    pendingRemove,
    saveOfficial,
    savePending,
    saving,
    selectedModel,
    setCopyBusy,
    setCopyOpen,
    setCopyReport,
    setCopyTargetModes,
    setCopyTargetModels,
    setDraft,
    setImportDiff,
    setImportError,
    setImportOpen,
    setPendingOfficial,
    setPendingRemove,
    trpcClient,
  } = props;
  return (
    <>
      {/* 删除模式的二次确认（#3622）：确认才从草稿里摘掉（保存后落库）。
          删的是「还没保存」的配置也不会静默 —— 弹窗里写明动作对象。 */}
      <ConfirmDialog
        danger
        description={`将移除「${pendingRemove === null ? "" : modeLabel(pendingRemove)}」模式的字段映射配置，点「保存适配器」后生效。`}
        onClose={() => {
          setPendingRemove(null);
        }}
        onConfirm={() => {
          if (pendingRemove !== null) {
            const removed = pendingRemove;
            setDraft((prev) => prev.filter((x) => x.mode !== removed));
            setActiveMode(null);
          }
          setPendingRemove(null);
        }}
        open={pendingRemove !== null}
        title="删除这个模式？"
      />

      {/* #5761：切模型时有未保存改动 → 保存 / 放弃 / 取消 */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="保存"
        description={
          pendingAction?.kind === "switch"
            ? `当前模型「${selectedModel}」有未保存改动。切换到「${pendingAction.name}」前要先保存吗？`
            : ""
        }
        extraLabel="放弃"
        onClose={cancelPending}
        onConfirm={() => {
          void savePending();
        }}
        onExtra={discardPending}
        open={pendingAction?.kind === "switch"}
        pending={saving}
        title="有未保存改动"
      />

      {/* #5761：还原默认二次确认 */}
      <ConfirmDialog
        danger
        description={`将丢弃「${selectedModel}」当前未保存的草稿，恢复为服务端当前存档（${draft.length} 个模式配置）。`}
        onClose={cancelPending}
        onConfirm={discardPending}
        open={pendingAction?.kind === "reset"}
        title="还原默认？"
      />
      {/* #5767：保存为官方预制前 diff + 确认 */}
      <ConfirmDialog
        confirmLabel="写入官方预制"
        description={
          <div className="flex flex-col gap-2 text-sm">
            <p>
              目标文件：
              <code className="font-mono text-xs">
                src/lib/workshop/model-adapter-defaults.json
              </code>
            </p>
            <p>受影响模型：{selectedModel}</p>
            <p>这会修改源码基线，需随代码提交才分发；取消不写文件。</p>
            <div className="bg-surface-2 rounded-lg px-3 py-2 text-xs">
              <p>新增模式：{officialDiff.added.join("、") || "无"}</p>
              <p>修改模式：{officialDiff.changed.join("、") || "无"}</p>
              <p>删除模式：{officialDiff.removed.join("、") || "无"}</p>
            </div>
          </div>
        }
        onClose={() => {
          setPendingOfficial(false);
        }}
        onConfirm={() => {
          setPendingOfficial(false);
          void saveOfficial();
        }}
        open={pendingOfficial}
        pending={officialSaving}
        title="保存为官方预制？"
      />
      {/* #5766：导入 diff 预览 */}
      <ConfirmDialog
        cancelLabel="取消"
        confirmLabel="应用导入"
        description={
          importError ? (
            <p className="text-destructive text-sm">导入失败：{importError}</p>
          ) : (
            <div className="flex flex-col gap-2 text-sm">
              <p>文件：{importDiff?.fileName}</p>
              <p>取消不写盘；确认后只更新当前草稿，仍需点“保存适配器”落库。</p>
              <div className="bg-surface-2 rounded-lg px-3 py-2 text-xs">
                <p>
                  新增模式：
                  {importDiff && importDiff.added.length > 0 ? importDiff.added.join("、") : "无"}
                </p>
                <p>
                  修改模式：
                  {importDiff && importDiff.changed.length > 0
                    ? importDiff.changed.join("、")
                    : "无"}
                </p>
                <p>
                  删除模式：
                  {importDiff && importDiff.removed.length > 0
                    ? importDiff.removed.join("、")
                    : "无"}
                </p>
              </div>
            </div>
          )
        }
        onClose={() => {
          setImportOpen(false);
          setImportError(null);
          setImportDiff(null);
        }}
        onConfirm={() => {
          if (importDiff) {
            setDraft(importDiff.next);
            setActiveMode(importDiff.next[0]?.mode ?? null);
          }
          setImportOpen(false);
          setImportError(null);
          setImportDiff(null);
        }}
        open={importOpen}
        pending={false}
        title="导入适配器 JSON"
      />
      {/* #5766：复制当前模式到其他模式/模型 */}
      <Dialog
        onOpenChange={(o) => {
          if (!o) {
            setCopyOpen(false);
            setCopyReport(null);
            setCopyTargetModes([]);
            setCopyTargetModels([]);
          }
        }}
        open={copyOpen && Boolean(current)}
      >
        <DialogContent className="max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>复制适配器</DialogTitle>
          </DialogHeader>
          {current && (
            <>
              <p className="text-ink-soft -mt-2 text-xs">
                复制「{modeLabel(current.mode)}」的映射到所选目标。覆盖目标会在确认后生效。
              </p>
              <div>
                <p className="text-ink mb-1 text-xs font-medium">同模型其他模式</p>
                <div className="flex max-h-32 flex-wrap gap-2 overflow-auto">
                  {availableModes
                    .filter((m) => m.code !== current.mode)
                    .map((m) => {
                      const checked = copyTargetModes.includes(m.code);
                      return (
                        <Label className="text-xs font-normal" key={m.code}>
                          <input
                            checked={checked}
                            className="mr-1"
                            onChange={(e) => {
                              setCopyTargetModes((prev) =>
                                e.target.checked
                                  ? [...prev, m.code]
                                  : prev.filter((x) => x !== m.code),
                              );
                            }}
                            type="checkbox"
                          />
                          {m.label}
                        </Label>
                      );
                    })}
                </div>
              </div>
              <div>
                <p className="text-ink mb-1 text-xs font-medium">其他模型（同名模式）</p>
                <div className="flex max-h-32 flex-col gap-1 overflow-auto">
                  {candidates
                    .filter((c) => c.name !== selectedModel)
                    .map((c) => {
                      const checked = copyTargetModels.includes(c.name);
                      return (
                        <Label className="text-xs font-normal" key={c.name}>
                          <input
                            checked={checked}
                            className="mr-1"
                            onChange={(e) => {
                              setCopyTargetModels((prev) =>
                                e.target.checked
                                  ? [...prev, c.name]
                                  : prev.filter((x) => x !== c.name),
                              );
                            }}
                            type="checkbox"
                          />
                          {c.name}
                        </Label>
                      );
                    })}
                </div>
              </div>
              {copyReport && <p className="text-ink-soft text-xs">{copyReport}</p>}
              <div className="flex justify-end gap-2">
                <Button
                  onClick={() => {
                    setCopyOpen(false);
                    setCopyReport(null);
                    setCopyTargetModes([]);
                    setCopyTargetModels([]);
                  }}
                  variant="outline"
                >
                  取消
                </Button>
                <Button
                  disabled={
                    copyBusy || (copyTargetModes.length === 0 && copyTargetModels.length === 0)
                  }
                  onClick={() => {
                    void (async () => {
                      setCopyBusy(true);
                      setCopyReport(null);
                      try {
                        if (copyTargetModes.length > 0) {
                          setDraft((prev) => {
                            const src = prev.find((a) => a.mode === current.mode);
                            if (!src) {
                              return prev;
                            }
                            const next = [...prev];
                            for (const m of copyTargetModes) {
                              const clone = {
                                ...src,
                                constants: (src.constants ?? []).map((cc) => ({ ...cc })),
                                inputs: src.inputs.map((i) => ({ ...i })),
                                mode: m,
                              };
                              const idx = next.findIndex((a) => a.mode === m);
                              next[idx === -1 ? next.length : idx] = clone;
                            }
                            return next;
                          });
                        }
                        const results = await Promise.allSettled(
                          copyTargetModels.map(async (modelName) => {
                            const doc = await trpcClient.llm.workshopAdaptersGet.query({
                              name: modelName,
                            });
                            const adapters = parseRemoteModeAdapters(doc.adapters);
                            const clone = {
                              ...current,
                              constants: (current.constants ?? []).map((cc) => ({ ...cc })),
                              inputs: current.inputs.map((i) => ({ ...i })),
                            };
                            const idx = adapters.findIndex((a) => a.mode === current.mode);
                            adapters[idx === -1 ? adapters.length : idx] = clone;
                            await trpcClient.llm.workshopAdaptersSave.mutate({
                              name: modelName,
                              adapters,
                            });
                            return modelName;
                          }),
                        );
                        const failures = results.flatMap((r, i) =>
                          r.status === "rejected"
                            ? [
                                `${copyTargetModels[i]}: ${r.reason instanceof Error ? r.reason.message : "失败"}`,
                              ]
                            : [],
                        );
                        if (failures.length > 0) {
                          setCopyReport(`部分失败：${failures.join("；")}`);
                        } else {
                          setCopyOpen(false);
                          setCopyTargetModes([]);
                          setCopyTargetModels([]);
                        }
                      } finally {
                        setCopyBusy(false);
                      }
                    })();
                  }}
                  variant="primary"
                >
                  {copyBusy ? "复制中…" : "确认复制"}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
};
