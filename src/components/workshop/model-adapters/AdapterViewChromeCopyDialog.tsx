"use client";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "~/components/ui/dialog";
import { Label } from "~/components/ui/label";
import { parseRemoteModeAdapters } from "~/lib/workshop/remote-model-adapter";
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
  candidates: Array<{ name: string }>;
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
  copyTargetModels,
  copyTargetModes,
  current,
  setDraft,
  trpcClient,
}: {
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  trpcClient: ReturnType<typeof useTRPCClient>;
}): Promise<Array<string>> => {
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
  return results.flatMap((r, i) =>
    r.status === "rejected"
      ? [`${copyTargetModels[i]}: ${r.reason instanceof Error ? r.reason.message : "失败"}`]
      : [],
  );
};

export const CopyAdapterDialog = ({
  availableModes,
  candidates,
  copyBusy,
  copyOpen,
  copyReport,
  copyTargetModes,
  copyTargetModels,
  current,
  selectedModel,
  setCopyBusy,
  setCopyOpen,
  setCopyReport,
  setCopyTargetModes,
  setCopyTargetModels,
  setDraft,
  trpcClient,
}: {
  availableModes: Array<{ code: string; label: string }>;
  candidates: Array<{ name: string }>;
  copyBusy: boolean;
  copyOpen: boolean;
  copyReport: string | null;
  copyTargetModels: Array<string>;
  copyTargetModes: Array<string>;
  current: RemoteModeAdapter | null;
  selectedModel: string;
  setCopyBusy: (v: boolean) => void;
  setCopyOpen: (v: boolean) => void;
  setCopyReport: (v: string | null) => void;
  setCopyTargetModels: React.Dispatch<React.SetStateAction<Array<string>>>;
  setCopyTargetModes: React.Dispatch<React.SetStateAction<Array<string>>>;
  setDraft: React.Dispatch<React.SetStateAction<Array<RemoteModeAdapter>>>;
  trpcClient: ReturnType<typeof useTRPCClient>;
}) => {
  const resetDialog = () => {
    setCopyOpen(false);
    setCopyReport(null);
    setCopyTargetModes([]);
    setCopyTargetModels([]);
  };
  return (
    /* 相关记录：复制当前模式到其他模式/模型 */
    <Dialog
      onOpenChange={(o) => {
        if (!o) {
          resetDialog();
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
            <CopyTargetModesSection
              availableModes={availableModes}
              copyTargetModes={copyTargetModes}
              currentMode={current.mode}
              setCopyTargetModes={setCopyTargetModes}
            />
            <CopyTargetModelsSection
              candidates={candidates}
              copyTargetModels={copyTargetModels}
              selectedModel={selectedModel}
              setCopyTargetModels={setCopyTargetModels}
            />
            {copyReport && <p className="text-ink-soft text-xs">{copyReport}</p>}
            <div className="flex justify-end gap-2">
              <Button onClick={resetDialog} variant="outline">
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
                      const failures = await copyAdaptersToTargets({
                        copyTargetModes,
                        copyTargetModels,
                        current,
                        setDraft,
                        trpcClient,
                      });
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
  );
};
