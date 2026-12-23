"use client";

import type { ImageGenerationPanelProps } from "../ImageGenerationPanelParts";

export function useImageGenerationSelection({
  byType,
  d,
  genTag,
  patch,
  resetSeededFor,
  setWfModes,
  wfList,
}: {
  byType: Map<string, ImageGenerationPanelProps["wfList"]>;
  d: ImageGenerationPanelProps["d"];
  genTag: string;
  patch: ImageGenerationPanelProps["patch"];
  resetSeededFor: ImageGenerationPanelProps["resetSeededFor"];
  setWfModes: ImageGenerationPanelProps["setWfModes"];
  wfList: ImageGenerationPanelProps["wfList"];
}) {
  const selectType = (code: string) => {
    resetSeededFor();
    setWfModes(null);
    /* 切类型时若当前模型标签在新类型下没有工作流
     * 也清掉，避免 SelectMenu 残留「幽灵选项」。如仍匹配则保留。 */
    const newTypeWfs = byType.get(code) ?? [];
    const newAvailTags = new Set<string>();
    for (const w of newTypeWfs) {
      for (const tag of w.modelTags ?? []) {
        newAvailTags.add(tag);
      }
    }
    const keepTag = genTag && newAvailTags.has(genTag) ? genTag : "";
    patch({
      mode: code,
      genModelTag: keepTag,
      workflowId: undefined,
      workflowName: undefined,
      workflowTaskType: undefined,
      workflowInputs: {},
      paramMap: undefined,
      workflowSinkId: undefined,
    });
  };
  const selectModelTag = (name: string) => {
    resetSeededFor();
    setWfModes(null);
    // 该模型下若只剩 1 个工作流，就直接选它，避免
    // 「选模型 → 再选工作流」两步。用户既然没歧义（只有 1 个），就不再让人
    // 多点一次。注意保持与显式换工作流等同的清空（workflowInputs/sinkId），
    // 并与下面 selectWorkflow 的字段集合完全一致；否则会出现「自动选的 wf
    // 比用户手动选的 wf 字段少一截」的诡异状态。
    const newTypeWfs = byType.get(d.mode) ?? [];
    const candidateWfs = newTypeWfs.filter((workflow) =>
      name ? (workflow.modelTags ?? []).includes(name) : true,
    );
    const onlyWf = candidateWfs.length === 1 ? candidateWfs[0] : null;
    if (onlyWf) {
      patch({
        genModelTag: name,
        workflowId: onlyWf.id,
        workflowName: onlyWf.name,
        workflowTaskType: onlyWf.taskType ?? undefined,
        workflowInputs: {},
        paramMap: undefined,
        workflowSinkId: undefined,
      });
    } else {
      patch({
        genModelTag: name,
        workflowId: undefined,
        workflowName: undefined,
        workflowTaskType: undefined,
        workflowInputs: {},
        paramMap: undefined,
        workflowSinkId: undefined,
      });
    }
  };
  const selectWorkflow = (wfId: string) => {
    const wf = wfList.find((item) => item.id === wfId);
    resetSeededFor();
    patch({
      workflowId: wfId,
      workflowName: wf?.name,
      workflowTaskType: wf?.taskType ?? undefined,
      workflowInputs: {},
      paramMap: undefined,
      workflowSinkId: undefined,
    });
  };

  return { selectModelTag, selectType, selectWorkflow };
}
