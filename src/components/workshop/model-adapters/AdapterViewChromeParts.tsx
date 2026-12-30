"use client";

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { useTRPCClient } from "~/trpc/react";
import { modeLabel } from "./AdapterMappingRows";
import { CopyAdapterDialog } from "./AdapterViewChromeCopyDialog";

type ImportDiff = {
  added: Array<string>;
  changed: Array<string>;
  fileName: string;
  ignored: number;
  next: Array<RemoteModeAdapter>;
  notice: string | null;
  removed: Array<string>;
};

type PendingAction = { kind: "switch"; name: string } | { kind: "reset" } | null;

type ModelAdapterOverlaysProps = {
  activeModeSetter: (m: string | null) => void;
  availableModes: Array<{ code: string; label: string }>;
  cachedDirtyModels: (models: Array<string>) => Array<string>;
  cancelPending: () => void;
  candidates: Array<{ kind: string; name: string }>;
  copyBusy: boolean;
  copyOpen: boolean;
  copyReport: string | null;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter | null;
  dirty: boolean;
  discardPending: () => void;
  draft: Array<RemoteModeAdapter>;
  importDiff: ImportDiff | null;
  importError: string | null;
  importOpen: boolean;
  invalidateAdapters: (models: Array<string>) => Promise<void>;
  officialDiff: { added: Array<string>; changed: Array<string>; removed: Array<string> };
  officialSaving: boolean;
  pendingAction: PendingAction;
  pendingOfficial: boolean;
  pendingRemove: string | null;
  savedBaseline: Array<RemoteModeAdapter>;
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
  setImportDiff: (v: ImportDiff | null) => void;
  setImportError: (v: string | null) => void;
  setImportOpen: (v: boolean) => void;
  setPendingOfficial: (v: boolean) => void;
  setPendingRemove: (v: string | null) => void;
  trpcClient: ReturnType<typeof useTRPCClient>;
};

const RemoveModeConfirm = ({
  pendingRemove,
  setActiveMode,
  setDraft,
  setPendingRemove,
}: {
  pendingRemove: string | null;
  setActiveMode: (m: string | null) => void;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setPendingRemove: (v: string | null) => void;
}) => (
  /* 删除模式的二次确认（相关记录）：确认才从草稿里摘掉（保存后落库）。
     删的是「还没保存」的配置也不会静默 —— 弹窗里写明动作对象。 */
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
);

const SwitchModelConfirm = ({
  cancelPending,
  discardPending,
  pendingAction,
  savePending,
  saving,
  selectedModel,
}: {
  cancelPending: () => void;
  discardPending: () => void;
  pendingAction: PendingAction;
  savePending: () => Promise<void>;
  saving: boolean;
  selectedModel: string;
}) => (
  /* 相关记录：切模型时有未保存改动 → 保存 / 放弃 / 取消 */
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
);

const ResetDraftConfirm = ({
  cancelPending,
  discardPending,
  pendingAction,
  savedBaseline,
  selectedModel,
}: {
  cancelPending: () => void;
  discardPending: () => void;
  pendingAction: PendingAction;
  savedBaseline: Array<RemoteModeAdapter>;
  selectedModel: string;
}) => (
  /* 相关记录：放弃未保存改动二次确认 */
  <ConfirmDialog
    danger
    description={`将丢弃「${selectedModel}」当前未保存的草稿，恢复到服务端当前生效存档（${savedBaseline.length} 个模式配置；可能是官方基线与本机云端覆盖的合并结果）。`}
    onClose={cancelPending}
    onConfirm={discardPending}
    open={pendingAction?.kind === "reset"}
    title="放弃未保存改动？"
  />
);

const SaveOfficialConfirm = ({
  officialDiff,
  officialSaving,
  pendingOfficial,
  saveOfficial,
  selectedModel,
  setPendingOfficial,
}: {
  officialDiff: { added: Array<string>; changed: Array<string>; removed: Array<string> };
  officialSaving: boolean;
  pendingOfficial: boolean;
  saveOfficial: () => Promise<void>;
  selectedModel: string;
  setPendingOfficial: (v: boolean) => void;
}) => (
  /* 相关记录：保存为官方预制前 diff + 确认 */
  <ConfirmDialog
    confirmLabel="写入官方预制"
    description={
      <div className="flex flex-col gap-2 text-sm">
        <p>
          目标文件：
          <code className="font-mono text-xs">src/lib/workshop/model-adapter-defaults.json</code>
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
);

const ImportDiffConfirm = ({
  importDiff,
  importError,
  importOpen,
  setActiveMode,
  setDraft,
  setImportDiff,
  setImportError,
  setImportOpen,
}: {
  importDiff: ImportDiff | null;
  importError: string | null;
  importOpen: boolean;
  setActiveMode: (m: string | null) => void;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  setImportDiff: (v: ImportDiff | null) => void;
  setImportError: (v: string | null) => void;
  setImportOpen: (v: boolean) => void;
}) => (
  /* 相关记录：导入 diff 预览 */
  <ConfirmDialog
    cancelLabel="取消"
    confirmLabel="应用导入"
    description={
      importError ? (
        <p className="text-destructive text-sm">导入失败：{importError}</p>
      ) : (
        <div className="flex flex-col gap-2 text-sm">
          <p>文件：{importDiff?.fileName}</p>
          {importDiff?.notice && <p className="text-warning-strong text-xs">{importDiff.notice}</p>}
          <p>取消不写盘；确认后只更新当前草稿，仍需点“保存适配器”落库。</p>
          <div className="bg-surface-2 rounded-lg px-3 py-2 text-xs">
            <p>
              新增模式：
              {importDiff && importDiff.added.length > 0 ? importDiff.added.join("、") : "无"}
            </p>
            <p>
              修改模式：
              {importDiff && importDiff.changed.length > 0 ? importDiff.changed.join("、") : "无"}
            </p>
            <p>
              删除模式：
              {importDiff && importDiff.removed.length > 0 ? importDiff.removed.join("、") : "无"}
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
);

export const ModelAdapterOverlays = (props: ModelAdapterOverlaysProps) => (
  <>
    <RemoveModeConfirm
      pendingRemove={props.pendingRemove}
      setActiveMode={props.activeModeSetter}
      setDraft={props.setDraft}
      setPendingRemove={props.setPendingRemove}
    />
    <SwitchModelConfirm
      cancelPending={props.cancelPending}
      discardPending={props.discardPending}
      pendingAction={props.pendingAction}
      savePending={props.savePending}
      saving={props.saving}
      selectedModel={props.selectedModel}
    />
    <ResetDraftConfirm
      cancelPending={props.cancelPending}
      discardPending={props.discardPending}
      pendingAction={props.pendingAction}
      savedBaseline={props.savedBaseline}
      selectedModel={props.selectedModel}
    />
    <SaveOfficialConfirm
      officialDiff={props.officialDiff}
      officialSaving={props.officialSaving}
      pendingOfficial={props.pendingOfficial}
      saveOfficial={props.saveOfficial}
      selectedModel={props.selectedModel}
      setPendingOfficial={props.setPendingOfficial}
    />
    <ImportDiffConfirm
      importDiff={props.importDiff}
      importError={props.importError}
      importOpen={props.importOpen}
      setActiveMode={props.activeModeSetter}
      setDraft={props.setDraft}
      setImportDiff={props.setImportDiff}
      setImportError={props.setImportError}
      setImportOpen={props.setImportOpen}
    />
    <CopyAdapterDialog
      availableModes={props.availableModes}
      cachedDirtyModels={props.cachedDirtyModels}
      candidates={props.candidates}
      copyBusy={props.copyBusy}
      copyOpen={props.copyOpen}
      copyReport={props.copyReport}
      copyTargetModels={props.copyTargetModels}
      copyTargetModes={props.copyTargetModes}
      current={props.current}
      dirty={props.dirty}
      invalidateAdapters={props.invalidateAdapters}
      selectedModel={props.selectedModel}
      setCopyBusy={props.setCopyBusy}
      setCopyOpen={props.setCopyOpen}
      setCopyReport={props.setCopyReport}
      setCopyTargetModels={props.setCopyTargetModels}
      setCopyTargetModes={props.setCopyTargetModes}
      setDraft={props.setDraft}
      trpcClient={props.trpcClient}
    />
  </>
);
