"use client";

// ── 模式身份条（作为编辑区第一张卡的卡片头）──────────────────────────
// 中文展示名就地编辑、已改 / 默认徽标、使用量读数。自动保存状态已挪到
// 页头全局状态区，不再在卡片里另起一条横条。

import type { ModeContract } from "~/lib/workshop/model-mode-contract";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";

import { contractModeLabel, isModeContractCustomized } from "../mode-contract-config";
import type { ModeContractEditorController } from "../hooks/use-mode-contract-editor";
import type { ModeUsage } from "../hooks/use-mode-contract-usage";
import { ModeNameField } from "./ModeNameField";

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

  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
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
  );
};
