"use client";

import { useMemo } from "react";

import { Button } from "~/components/ui/button";
import type { RemoteModeAdapter } from "~/lib/workshop/remote-model-adapter";
import type { useModeContracts } from "~/components/workshop/mode-contract/hooks/use-mode-contracts";
import { hasMissingRequiredInput } from "./adapter-input-coverage";
import { hasConstantErrors, hasAdapterRowErrors } from "./AdapterMappingRows";

export { ModelAdapterOverlays } from "./AdapterViewChromeParts";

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
    () => draft.some((adapter) => hasMissingRequiredInput(adapter, modeContracts)),
    [draft, modeContracts],
  );
  return { officialDiff, hasRowErrors, hasRequiredMissing };
}

function disabledWith(blocked: boolean, saving: boolean, extra: boolean): boolean {
  return blocked || saving || extra;
}

function officialDisabled(blocked: boolean, officialSaving: boolean, saving: boolean): boolean {
  return blocked || officialSaving || saving;
}

function saveDisabled(
  blocked: boolean,
  saving: boolean,
  dirty: boolean,
  hasRowErrors: boolean,
  hasRequiredMissing: boolean,
): boolean {
  return blocked || saving || !dirty || hasRowErrors || hasRequiredMissing;
}

export const ModelAdapterActionBar = (props: {
  blocked: boolean;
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
        disabled={disabledWith(blocked, false, !selectedModel)}
        onClick={() => {
          exportJson("current");
        }}
        variant="outline"
      >
        导出 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={disabledWith(blocked, false, !selectedModel)}
        onClick={() => importInputRef.current?.click()}
        variant="outline"
      >
        导入 JSON
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={disabledWith(blocked, saving, !current)}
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
          disabled={officialDisabled(blocked, officialSaving, saving)}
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
        disabled={disabledWith(blocked, saving, !dirty)}
        onClick={() => {
          reset();
        }}
        variant="outline"
      >
        放弃未保存改动
      </Button>
      <Button
        className="h-auto px-4 py-2"
        disabled={saveDisabled(blocked, saving, dirty, hasRowErrors, hasRequiredMissing)}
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
