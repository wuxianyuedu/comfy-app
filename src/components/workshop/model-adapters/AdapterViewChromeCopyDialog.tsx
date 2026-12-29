"use client";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
import { getWorkflowType } from "~/lib/workflow/workflow-types";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { useTRPCClient } from "~/trpc/react";
import { modeLabel } from "./AdapterMappingRows";

const CopyTargetModesSection = ({
  availableModes,
  copyTargetModes,
  currentMode,
  setCopyTargetModes,
}: {
  availableModes: Array<{ code: string; label: string }>;
  copyTargetModes: Array<string>;
  currentMode: string;
  setCopyTargetModes: React.Dispatch<React.SetStateAction<Array<string>>>;
}) => (
  <div>
    <p className="text-ink mb-1 text-xs font-medium">同模型其他模式</p>
    <div className="flex max-h-32 flex-wrap gap-2 overflow-auto">
      {availableModes
        .filter((m) => m.code !== currentMode)
        .map((m) => {
          const checked = copyTargetModes.includes(m.code);
          return (
            <Label className="text-xs font-normal" key={m.code}>
              <input
                checked={checked}
                className="mr-1"
                onChange={(e) => {
                  setCopyTargetModes((prev) =>
                    e.target.checked ? [...prev, m.code] : prev.filter((x) => x !== m.code),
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
);

const CopyTargetModelsSection = ({
  candidates,
  copyTargetModels,
  selectedModel,
  setCopyTargetModels,
}: {
  candidates: Array<{ kind: string; name: string }>;
  copyTargetModels: Array<string>;
  selectedModel: string;
  setCopyTargetModels: React.Dispatch<React.SetStateAction<Array<string>>>;
}) => (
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
                    e.target.checked ? [...prev, c.name] : prev.filter((x) => x !== c.name),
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
);

const copyAdaptersToTargets = async ({
  candidates,
  copyTargetModels,
  copyTargetModes,
  current,
  invalidateAdapters,
  selectedModel,
  setDraft,
  trpcClient,
}: {
  candidates: Array<{ kind: string; name: string }>;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter;
  invalidateAdapters: (models: Array<string>) => Promise<void>;
  selectedModel: string;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  trpcClient: ReturnType<typeof useTRPCClient>;
}): Promise<Array<string>> => {
  const sourceKind = candidates.find((c) => c.name === selectedModel)?.kind ?? null;
  const incompatibleModes =
    sourceKind === null
      ? []
      : copyTargetModes.filter((mode) => getWorkflowType(mode)?.category !== sourceKind);
  const incompatibleModels = copyTargetModels.filter((name) => {
    if (sourceKind === null) {
      return false;
    }
    const candidate = candidates.find((c) => c.name === name);
    return candidate !== undefined && candidate.kind !== sourceKind;
  });
  if (incompatibleModes.length > 0 || incompatibleModels.length > 0) {
    const parts: Array<string> = [];
    if (incompatibleModes.length > 0) {
      parts.push(`模式类别不匹配：${incompatibleModes.join("、")}`);
    }
    if (incompatibleModels.length > 0) {
      parts.push(`模型类别不匹配：${incompatibleModels.join("、")}`);
    }
    return [parts.join("；")];
  }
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
      const doc = await trpcClient.llm.workshopAdaptersGet.query({ name: modelName });
      const adapters = parseRemoteModeAdapters(doc.adapters);
      const clone = {
        ...current,
        constants: (current.constants ?? []).map((cc) => ({ ...cc })),
        inputs: current.inputs.map((i) => ({ ...i })),
      };
      const idx = adapters.findIndex((a) => a.mode === current.mode);
      adapters[idx === -1 ? adapters.length : idx] = clone;
      await trpcClient.llm.workshopAdaptersSave.mutate({ name: modelName, adapters });
      return modelName;
    }),
  );
  const succeededModels: Array<string> = [];
  const failures: Array<string> = [];
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      const reason: unknown = r.reason;
      failures.push(`${copyTargetModels[i]}: ${reason instanceof Error ? reason.message : "失败"}`);
      return;
    }
    succeededModels.push(r.value);
  });
  if (succeededModels.length > 0) {
    await invalidateAdapters(succeededModels);
  }
  return failures;
};

type CopyAdapterDialogProps = {
  availableModes: Array<{ code: string; label: string }>;
  cachedDirtyModels: (models: Array<string>) => Array<string>;
  candidates: Array<{ kind: string; name: string }>;
  copyBusy: boolean;
  copyOpen: boolean;
  copyReport: string | null;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter | null;
  dirty: boolean;
  invalidateAdapters: (models: Array<string>) => Promise<void>;
  selectedModel: string;
  setCopyBusy: (v: boolean) => void;
  setCopyOpen: (v: boolean) => void;
  setCopyReport: (v: string | null) => void;
  setCopyTargetModels: React.Dispatch<React.SetStateAction<Array<string>>>;
  setCopyTargetModes: React.Dispatch<React.SetStateAction<Array<string>>>;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  trpcClient: ReturnType<typeof useTRPCClient>;
};

export const CopyAdapterDialog = (props: CopyAdapterDialogProps) => {
  const resetDialog = () => {
    props.setCopyOpen(false);
    props.setCopyReport(null);
    props.setCopyTargetModes([]);
    props.setCopyTargetModels([]);
  };
  const dirtyTargets = props.copyOpen ? props.cachedDirtyModels(props.copyTargetModels) : [];
  const sourceKind = props.candidates.find((c) => c.name === props.selectedModel)?.kind ?? null;
  const compatibleModes = props.availableModes.filter(
    (m) => sourceKind === null || getWorkflowType(m.code)?.category === sourceKind,
  );
  const compatibleCandidates = props.candidates.filter(
    (c) => c.name !== props.selectedModel && (sourceKind === null || c.kind === sourceKind),
  );
  return (
    /* 相关记录：复制当前模式到其他模式/模型 */
    <Dialog
      onOpenChange={(o) => {
        if (!o) {
          resetDialog();
        }
      }}
      open={props.copyOpen && Boolean(props.current)}
    >
      <DialogContent className="max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>复制适配器</DialogTitle>
        </DialogHeader>
        {props.current && (
          <>
            <p className="text-ink-soft -mt-2 text-xs">
              复制「{modeLabel(props.current.mode)}
              」的映射到所选目标。同模型其他模式：仅修改当前草稿，点「保存适配器」后生效。其他模型：立即写入目标模型存档，覆盖同名模式。
            </p>
            {props.dirty && (
              <p className="text-warning-strong text-xs">
                当前草稿含未保存改动：跨模型复制会把这些改动一并写入目标模型。
              </p>
            )}
            {dirtyTargets.length > 0 && (
              <p className="text-warning-strong text-xs">
                以下目标模型在本页有未保存草稿，复制会覆盖它们：{dirtyTargets.join("、")}。
              </p>
            )}
            <CopyTargetModesSection
              availableModes={compatibleModes}
              copyTargetModes={props.copyTargetModes}
              currentMode={props.current.mode}
              setCopyTargetModes={props.setCopyTargetModes}
            />
            <CopyTargetModelsSection
              candidates={compatibleCandidates}
              copyTargetModels={props.copyTargetModels}
              selectedModel={props.selectedModel}
              setCopyTargetModels={props.setCopyTargetModels}
            />
            {props.copyReport && <p className="text-ink-soft text-xs">{props.copyReport}</p>}
            <div className="flex justify-end gap-2">
              <Button onClick={resetDialog} variant="outline">
                取消
              </Button>
              <Button
                disabled={
                  props.copyBusy ||
                  (props.copyTargetModes.length === 0 && props.copyTargetModels.length === 0)
                }
                onClick={() => {
                  void (async () => {
                    if (!props.current) {
                      return;
                    }
                    props.setCopyBusy(true);
                    props.setCopyReport(null);
                    try {
                      const failures = await copyAdaptersToTargets({
                        candidates: props.candidates,
                        copyTargetModes: props.copyTargetModes,
                        copyTargetModels: props.copyTargetModels,
                        current: props.current,
                        invalidateAdapters: props.invalidateAdapters,
                        selectedModel: props.selectedModel,
                        setDraft: props.setDraft,
                        trpcClient: props.trpcClient,
                      });
                      if (failures.length > 0) {
                        props.setCopyReport(`部分失败：${failures.join("；")}`);
                      } else {
                        props.setCopyOpen(false);
                        props.setCopyTargetModes([]);
                        props.setCopyTargetModels([]);
                      }
                    } finally {
                      props.setCopyBusy(false);
                    }
                  })();
                }}
                variant="primary"
              >
                {props.copyBusy ? "复制中…" : "确认复制"}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};
