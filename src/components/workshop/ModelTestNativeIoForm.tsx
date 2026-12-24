"use client";

// ── 测试模型 · 工作流原生 IO 表单（仅本地工作流候选）────────────────────
// 直接按选中工作流的富化 workflowIO 渲染（与工作流库「画布」页签同一个
// DynamicWorkflowForm，compact 档）：填的是工作流自身暴露的 pin，而不是
// 模式契约口。值 / seed 四态住在 controller 的会话格里，本件只做展示与上抛。

import { DynamicWorkflowForm } from "~/components/studio/workflow-form/DynamicWorkflowForm";
import { resolveEntryRequired } from "~/components/studio/workflow/workflow-io.ts";
import { Button } from "~/components/ui/button";

import type { ModelTestController } from "./hooks/model-test-controller";
import { ContractRequiredBadge } from "./mode-contract/ContractRequiredBadge";

export const ModelTestNativeIoForm = ({ c }: { c: ModelTestController }) => {
  if (c.workflowDetailLoading) {
    return <p className="text-ink-muted text-xs leading-relaxed">正在读取工作流 IO…</p>;
  }
  if (c.workflowDetailError !== null) {
    return (
      <div
        className="border-destructive/20 bg-destructive/8 text-destructive flex items-start justify-between gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed"
        role="alert"
      >
        <span className="min-w-0 flex-1">{c.workflowDetailError}</span>
        <Button
          className="text-destructive text-2xs h-auto shrink-0 px-2 py-0.5"
          onClick={c.retryWorkflowDetail}
          size="sm"
          variant="ghost"
        >
          重试
        </Button>
      </div>
    );
  }
  if (c.workflowIO === null || Object.keys(c.workflowIO).length === 0) {
    return (
      <p className="bg-subtle text-ink-muted rounded-lg px-3 py-2 text-xs leading-relaxed">
        该工作流还没有暴露输入参数 —— 到工作流编辑器的 IO 面板勾选要测试的端口后再回来。
      </p>
    );
  }
  return (
    <DynamicWorkflowForm
      compact
      io={c.workflowIO}
      mode={c.mode}
      onChange={c.setNativeValues}
      onSeedModeChange={c.setNativeSeedMode}
      rowBadge={(entry) => (
        <ContractRequiredBadge required={resolveEntryRequired(entry, c.mode) === true} />
      )}
      seedModes={c.nativeSeedModes}
      showOutputs={false}
      values={c.nativeValues}
      workflowId={c.selectedWorkflow?.id}
    />
  );
};
