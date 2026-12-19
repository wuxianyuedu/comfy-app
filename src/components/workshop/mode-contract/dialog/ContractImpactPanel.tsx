"use client";

// ── 契约变更的影响面（ISSUE #5747）────────────────────────────────────
// 使用量由 `useModeContractUsage` 统一提供（与左栏导航同一份数字，不另算一套）；
// 风险按「草稿 vs 成品配置」的差集推导，保存前即可见，不依赖写入后运行结果。

import { useMemo } from "react";

import { Disclosure } from "~/components/ui/disclosure";
import { SectionLabel } from "~/components/ui/section-label";
import { requiredInputsFor, type ModeContract } from "~/lib/workshop/model-mode-contract";

import type { ModeUsage } from "../hooks/use-mode-contract-usage";

export const ContractImpactPanel = ({
  draft,
  configured,
  usage,
}: {
  configured: ReadonlyArray<ModeContract>;
  draft: ModeContract;
  usage: ModeUsage | undefined;
}) => {
  const analysis = useMemo(() => {
    const base = configured.find((c) => c.mode === draft.mode);
    if (!base) {
      return { removed: [], added: [], requiredOn: [], requiredOff: [] };
    }
    const baseIds = new Set(base.inputs);
    const draftIds = new Set(draft.inputs);
    const baseRequired = new Set(requiredInputsFor(base));
    const draftRequired = new Set(requiredInputsFor(draft));
    return {
      removed: base.inputs.filter((id) => !draftIds.has(id)),
      added: draft.inputs.filter((id) => !baseIds.has(id)),
      requiredOn: draft.inputs.filter((id) => draftRequired.has(id) && !baseRequired.has(id)),
      requiredOff: draft.inputs.filter((id) => baseRequired.has(id) && !draftRequired.has(id)),
    };
  }, [configured, draft]);

  const workflows = usage?.workflows ?? 0;
  const models = usage?.models ?? 0;
  const risks = [
    ...analysis.removed.map(
      (id) => `删除 ${id}：${workflows} 条工作流可能缺落点、${models} 个模型适配器需补字段`,
    ),
    ...analysis.requiredOn.map((id) => `把 ${id} 设为必填：使用方需补上这一口`),
    ...analysis.added
      .filter((id) => id.startsWith("custom-") || /^reference-image-\d+$/.test(id))
      .map((id) => `新增 ${id}：远端通道不承接，仅本地工作流可用`),
  ];

  return (
    <div className="flex flex-col gap-2">
      <SectionLabel>影响面</SectionLabel>
      <p className="text-ink-soft text-xs">
        本模式被 <span className="text-ink font-medium tabular-nums">{workflows}</span> 条工作流、
        <span className="text-ink font-medium tabular-nums"> {models}</span> 个模型适配器使用。
      </p>
      {(workflows > 0 || models > 0) && (
        <Disclosure
          className="text-ink-muted hover:text-ink text-xs"
          marker="chevron"
          panelClassName="mt-2 flex flex-col gap-1 text-xs"
          trigger={<>查看使用方清单</>}
        >
          {/* 清单按「每个使用方一行」渲染，与顶部 workflows/models 计数同口径。不同工作流可能
           * 同名（如两个 image_minimax_h3_image_t2i），故 key 带 index 保证唯一；不去重——
           * 去重会静默少列一个使用方、与计数对不上。这些 <p> 无内部状态、每次全量重渲染。 */}
          {usage?.workflowNames.map((name, i) => (
            <p key={`w-${name}-${i}`}>工作流：{name}</p>
          ))}
          {usage?.modelNames.map((name, i) => (
            <p key={`m-${name}-${i}`}>模型：{name}</p>
          ))}
        </Disclosure>
      )}
      {risks.length > 0 ? (
        <ul className="text-warning-strong flex flex-col gap-1 text-xs">
          {risks.map((risk) => (
            <li key={risk}>{risk}</li>
          ))}
        </ul>
      ) : (
        <p className="text-ink-faint text-2xs">当前草稿没有影响使用方的结构变更。</p>
      )}
    </div>
  );
};
