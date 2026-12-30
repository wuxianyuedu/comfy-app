"use client";

// ── 模式身份条 + 自动保存状态 ────────────────────────────────────────
// 从 `ModeContractDraftPanel` 拆出：中文展示名就地编辑、已改 / 默认徽标、
// 使用量读数与常驻顶部的自动保存状态同属「这一模式是谁、存没存」。

import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { cn } from "~/lib/utils";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import { contractModeLabel, isModeContractCustomized } from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { ModeNameField } from "./ModeNameField";

/** 自动保存状态的文案与色档（从视图里拆出，避免深层三元推高圈复杂度）。 */
function saveStatusOf(controller: ModeContractEditorController): { text: string; tone: string } {
  if (controller.saveError !== null) {
    return { text: "自动保存失败", tone: "text-danger-strong" };
  }
  if (controller.saving) {
    return { text: "正在保存…", tone: "text-warning-strong" };
  }
  if (controller.dirty) {
    return { text: "有修改待自动保存", tone: "text-warning-strong" };
  }
  if (controller.saved) {
    return { text: "已自动保存", tone: "text-success-strong" };
  }
  return { text: "修改即自动保存", tone: "text-ink-muted" };
}

export const ContractIdentityCard = ({
  controller,
  draft,
  onRetryUsage,
  usage,
  usageError = null,
}: {
  controller: ModeContractEditorController;
  draft: ModeContract;
  onRetryUsage?: (() => void) | undefined;
  usage: ModeUsage | undefined;
  usageError?: string | null;
}) => {
  const displayLabel = contractModeLabel(draft.mode, controller.stored);
  const customized = isModeContractCustomized(draft.mode, controller.stored, controller.configured);
  const saveStatus = saveStatusOf(controller);
  const otherFailed = controller.failedModes.filter((code) => code !== draft.mode);

  return (
    <section className="border-border bg-surface rounded-xl border p-5 shadow-sm">
      <div className="border-border flex flex-wrap items-start justify-between gap-3 border-b pb-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-ink-bright flex flex-wrap items-center gap-1.5 text-base font-semibold">
              <ModeNameField
                key={`${draft.mode}:${displayLabel}`}
                label={displayLabel}
                mode={draft.mode}
                onRename={controller.renameMode}
              />
              <span className="text-ink font-normal">的统一对外参数</span>
            </h2>
            <Badge size="pill-md" tone={customized ? "warning" : "success"}>
              {customized ? "已改" : "默认"}
            </Badge>
          </div>
          <p className="text-ink-faint text-xs">{draft.inputs.length} 个输入口</p>
        </div>
        <div className="text-ink-muted text-2xs flex flex-wrap items-center gap-3">
          <span className="tabular-nums">
            {usageError === null
              ? `${usage?.workflows ?? 0} 条工作流 · ${usage?.models ?? 0} 个适配器`
              : "使用量读取失败"}
          </span>
          {usageError !== null && onRetryUsage && (
            <Button aria-label="重试读取使用量" onClick={onRetryUsage} size="xs" variant="outline">
              重试读取
            </Button>
          )}
        </div>
      </div>

      <div className="border-border-subtle bg-surface text-2xs z-base sticky top-0 -mx-5 mt-4 -mb-5 flex flex-wrap items-center gap-2 rounded-b-xl border-t px-5 py-2">
        <span
          aria-atomic="true"
          aria-live="polite"
          className={cn("font-medium", saveStatus.tone)}
          role="status"
        >
          {saveStatus.text}
        </span>
        {controller.saveError !== null && (
          <span aria-live="assertive" className="text-danger-strong" role="alert">
            自动保存失败：{controller.saveError}
          </span>
        )}
        {controller.saveError !== null && (
          <Button
            aria-label="重试保存"
            onClick={() => {
              void controller.save();
            }}
            size="xs"
            variant="outline"
          >
            重试保存
          </Button>
        )}
        {otherFailed.length > 0 && (
          <span className="text-warning-strong flex flex-wrap items-center gap-1" role="status">
            另有 {otherFailed.length} 个模式保存失败：
            {otherFailed.map((code) => {
              const label = contractModeLabel(code, controller.stored);
              return (
                <Button
                  aria-label={`转到保存失败的模式 ${label}`}
                  className="text-warning-strong text-2xs h-auto px-1 py-0 underline"
                  key={code}
                  onClick={() => {
                    controller.selectMode(code);
                  }}
                  size="xs"
                  variant="ghost"
                >
                  {label}
                </Button>
              );
            })}
          </span>
        )}
      </div>
    </section>
  );
};
