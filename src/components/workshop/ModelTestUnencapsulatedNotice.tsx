"use client";

// ── 未封装工作流的提示与直达入口（#5713）─────────────────────────────────
// 未完成工坊封装的工作流不进候选项（为什么见 model-test-config 的
// testCandidatesForKind）；这个组件只负责把「少了哪几条、去哪里补」摆出来。
// 点击某一条由调用方执行 `requestWorkflowOpen`（切库 + 选中该条）。

import { Button } from "~/components/ui/button";

import type { UnencapsulatedWorkflow } from "./model-test-config";

export function ModelTestUnencapsulatedNotice({
  onOpen,
  workflows,
}: {
  /** 打开某条工作流对应的库详情（默认停在「编辑对外参数」）。 */
  onOpen: (workflowId: string) => void;
  /** 当前用途下未封装、因而不可测的工作流。 */
  workflows: Array<UnencapsulatedWorkflow>;
}) {
  if (workflows.length === 0) {
    return null;
  }
  return (
    <div className="border-warning/30 bg-warning/10 text-warning-strong rounded-lg border px-3 py-2 text-xs leading-relaxed">
      <p className="font-semibold">{workflows.length} 个工作流未完成工坊封装，暂不可测</p>
      <p className="mt-0.5">补完对外参数映射后会自动回到候选树。</p>
      <div className="mt-2 flex flex-col gap-1">
        {workflows.slice(0, 3).map((workflow) => (
          <Button
            className="text-2xs h-auto justify-start px-2 py-1 text-left"
            key={workflow.id}
            onClick={() => {
              onOpen(workflow.id);
            }}
            size="xs"
            type="button"
            variant="outline"
          >
            {workflow.name} · 去封装
          </Button>
        ))}
      </div>
      {workflows.length > 3 && (
        <p className="text-2xs mt-1">等 {workflows.length} 个，其余在库内查看</p>
      )}
    </div>
  );
}
