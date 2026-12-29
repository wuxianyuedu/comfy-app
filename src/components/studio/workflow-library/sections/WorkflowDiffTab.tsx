"use client";

/** 两份工作流的结构化差异视图。 */
import { useMemo, useState } from "react";

import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import type { WorkflowFileDiff } from "~/lib/workflow/workflow-file-diff";

import type { WorkflowDiffMeta } from "./WorkflowMetaChanges";
import {
  buildDiffSummaryText,
  collectNodeTypes,
  filterDiff,
  type Diff,
  type DiffSelfMeta,
  type KindFilter,
  type Target,
  type Variant,
} from "./workflow-diff-tab-derived";
import {
  DiffErrorNotice,
  DiffResultAccordion,
  DiffStaleBanner,
  DiffStatusLines,
  DiffSummaryToolbar,
  DiffTargetSelector,
} from "./WorkflowDiffTabParts";

export const WorkflowDiffTab = ({
  diff,
  diskDirty = false,
  diskNote = null,
  fileDiff,
  metaDiff,
  selfMeta,
  target,
  error,
  loading,
  onTargetChange,
  stale = false,
  variants,
}: {
  diff: Diff | null | undefined;
  /** 磁盘行相对库里快照有改动时，多给一个「磁盘当前内容」对比目标。 */
  diskDirty?: boolean;
  /** 对比磁盘当前内容时的读数说明（丢失 / 已一致）；正常有差异时为 null。 */
  diskNote?: string | null | undefined;
  error: string | null;
  /** 两份 RAW 的文件级统一 diff；旧装配不传时整块不渲染。 */
  fileDiff?: WorkflowFileDiff | null | undefined;
  loading: boolean;
  /** 应用侧元数据差异（连线 / 模式 / 参数整行配置）；旧装配不传时整块不渲染。 */
  metaDiff?: WorkflowDiffMeta | null | undefined;
  onTargetChange: (id: string | undefined) => void;
  /** 原版（当前行）侧的对外参数配置 + id / 名，喂「对外参数对比」的只读画布。 */
  selfMeta?: DiffSelfMeta;
  /**
   * 选中目标那一行在**别处**被改写过（例如「同步」刚落库）：
   * 这份对比是改写之前算的，要点一次对比目标才会重算。省略 = 按最新处理。
   */
  stale?: boolean;
  target: Target | null | undefined;
  variants: Array<Variant> | undefined;
}) => {
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [nodeTypeFilter, setNodeTypeFilter] = useState<string>("all");
  const [copyMsg, setCopyMsg] = useState<string | null>(null);
  const copySummary = useCopyFeedback({
    onSuccess: () => {
      setCopyMsg("已复制");
    },
    onFailure: () => {
      setCopyMsg(copyFailureText("复制摘要"));
    },
  });

  const nodeTypes = useMemo(() => collectNodeTypes(diff), [diff]);

  const filtered = useMemo(
    () => filterDiff(diff, kindFilter, nodeTypeFilter),
    [diff, kindFilter, nodeTypeFilter],
  );

  const summaryText = useMemo(
    () => buildDiffSummaryText({ diff, fileDiff, metaDiff, target }),
    [diff, fileDiff, metaDiff, target],
  );

  return (
    <div className="flex flex-col gap-4">
      <DiffTargetSelector
        diskDirty={diskDirty}
        diskNote={diskNote}
        metaDiff={metaDiff}
        onTargetChange={onTargetChange}
        target={target}
        variants={variants}
      />

      <DiffErrorNotice error={error} />
      {stale && <DiffStaleBanner onTargetChange={onTargetChange} target={target} />}
      <DiffStatusLines diff={diff} loading={loading} target={target} variants={variants} />
      {diff !== undefined && diff !== null && filtered !== null && (
        <>
          <DiffSummaryToolbar
            copyMsg={copyMsg}
            diff={diff}
            kindFilter={kindFilter}
            nodeTypeFilter={nodeTypeFilter}
            nodeTypes={nodeTypes}
            onCopySummary={() => {
              setCopyMsg(null);
              copySummary(summaryText);
            }}
            onKindFilterChange={setKindFilter}
            onNodeTypeFilterChange={setNodeTypeFilter}
          />
          <DiffResultAccordion
            fileDiff={fileDiff}
            filtered={filtered}
            metaDiff={metaDiff}
            selfMeta={selfMeta}
            target={target}
          />
        </>
      )}
    </div>
  );
};
