"use client";

/** 工作流差异页签的展示子组件：目标选择、状态提示、筛选工具条与差异手风琴。 */
import { Copy, Download } from "lucide-react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "~/components/ui/accordion";
import { Button } from "~/components/ui/button";
import { SelectChip } from "~/components/ui/select-chip";
import { SelectMenu } from "~/components/ui/select-menu";
import { downloadText } from "~/lib/browser-io";
import type { WorkflowFileDiff } from "~/lib/workflow/workflow-file-diff";
import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";

import { SOURCE_LABELS } from "../workflow-library-config";
import { WorkflowFileDiffSplit } from "./WorkflowFileDiffSplit";
import { WorkflowNodeChanges } from "./WorkflowNodeChanges";
import {
  WorkflowDiskMetaNote,
  SECTION_TRIGGER_CLASS,
  type WorkflowDiffMeta,
} from "./WorkflowMetaChanges";
import { WorkflowParamDiffSection } from "./WorkflowParamDiffSection";
import type {
  Diff,
  DiffSelfMeta,
  FilteredDiff,
  KindFilter,
  Target,
  Variant,
} from "./workflow-diff-tab-derived";

/** 对比目标选择区：同名版本 chip（含磁盘当前内容）+ 当前目标 / 说明。 */
export const DiffTargetSelector = ({
  diskDirty,
  diskNote,
  metaDiff,
  onTargetChange,
  target,
  variants,
}: {
  diskDirty: boolean;
  diskNote: string | null;
  metaDiff: WorkflowDiffMeta | null | undefined;
  onTargetChange: (id: string | undefined) => void;
  target: Target | null | undefined;
  variants: Array<Variant> | undefined;
}) => (
  <div className="flex flex-col gap-2">
    <p className="text-ink-muted text-xs">同名工作流（磁盘 / 官方 / 云端）：</p>
    {variants === undefined ? (
      <p className="text-ink-faint text-xs">读取同名版本中…</p>
    ) : variants.length === 0 && !diskDirty ? (
      <p className="text-ink-faint text-xs">
        没有其他同名版本可对比（同来源的副本不参与对比）。先把本地工作流转为官方 /
        云端，或在另一来源导入同名工作流。
      </p>
    ) : (
      <div aria-label="选择对比目标" className="flex flex-wrap gap-2" role="radiogroup">
        {/* 磁盘行有改动时，先给「磁盘当前内容」这一目标：同步前就能看清改了哪些。 */}
        {diskDirty && (
          <SelectChip
            key={DISK_CURRENT_TARGET_ID}
            onClick={() => {
              onTargetChange(DISK_CURRENT_TARGET_ID);
            }}
            selected={target?.id === DISK_CURRENT_TARGET_ID}
            shape="pill"
          >
            磁盘当前内容（未同步）
          </SelectChip>
        )}
        {variants.map((variant) => (
          <SelectChip
            key={variant.id}
            onClick={() => {
              onTargetChange(variant.id);
            }}
            selected={target?.id === variant.id}
            shape="pill"
          >
            {SOURCE_LABELS[variant.source]} · {variant.name}
          </SelectChip>
        ))}
      </div>
    )}
    {target !== null && target !== undefined && (
      <p className="text-ink-faint text-xs">
        当前对比：{target.name}（{SOURCE_LABELS[target.source]}）
      </p>
    )}
    {/* oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据 */}
    {diskNote !== null && diskNote !== undefined && (
      <p className="text-ink-muted text-xs" role="status">
        {diskNote}
      </p>
    )}
    {/* 「磁盘当前内容」只比 RAW：元数据住在库里，磁盘文件不带。 */}
    {target?.id === DISK_CURRENT_TARGET_ID && (metaDiff === undefined || metaDiff === null) && (
      <WorkflowDiskMetaNote />
    )}
  </div>
);

/** 差异读取失败提示。 */
export const DiffErrorNotice = ({ error }: { error: string | null }) =>
  error === null ? null : (
    <p className="text-destructive text-xs" role="alert">
      {error}
    </p>
  );

/** 目标行刚被改写时的过期提示与重新对比入口。 */
export const DiffStaleBanner = ({
  onTargetChange,
  target,
}: {
  onTargetChange: (id: string | undefined) => void;
  target: Target | null | undefined;
}) => (
  /* 对比目标那一行刚被改写（同步落库）时，下面这份差异是改写之前算的 —— 与其让用户
     对着旧数字以为「同步没生效」，不如直说并给出动作。反方向的旧读数（磁盘行刚同步、
     dirty 已翻回 false 却还挂着「未同步」chip）由调用方在 `diskDirty` 上做归一。 */
  <div className="border-border-strong bg-surface-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2">
    <p className="text-ink-muted text-xs" role="status">
      对比内容已过期：这条工作流刚被改写（例如刚同步过磁盘内容），下面的差异是改写之前算的。
    </p>
    <Button
      onClick={() => {
        onTargetChange(target?.id);
      }}
      size="sm"
      variant="outline"
    >
      重新对比
    </Button>
  </div>
);

/** 读取中 / 无可对比目标的状态行。 */
export const DiffStatusLines = ({
  diff,
  loading,
  target,
  variants,
}: {
  diff: Diff | null | undefined;
  loading: boolean;
  target: Target | null | undefined;
  variants: Array<Variant> | undefined;
}) => (
  <>
    {loading && (
      <p className="text-ink-muted text-xs" role="status">
        读取差异中…
      </p>
    )}
    {!loading &&
      diff === null &&
      variants !== undefined &&
      variants.length > 0 &&
      target?.id !== DISK_CURRENT_TARGET_ID && (
        <p className="text-ink-muted text-xs">没有可对比的目标（同名版本没有可读内容）。</p>
      )}
  </>
);

/** 差异筛选（类别 chip + 节点类型菜单）与复制摘要 / 导出 JSON 动作。 */
export const DiffSummaryToolbar = ({
  copyMsg,
  diff,
  kindFilter,
  nodeTypeFilter,
  nodeTypes,
  onCopySummary,
  onKindFilterChange,
  onNodeTypeFilterChange,
}: {
  copyMsg: string | null;
  diff: Diff;
  kindFilter: KindFilter;
  nodeTypeFilter: string;
  nodeTypes: Array<string>;
  onCopySummary: () => void;
  onKindFilterChange: (kind: KindFilter) => void;
  onNodeTypeFilterChange: (type: string) => void;
}) => (
  <div className="flex flex-wrap items-center gap-2">
    <span className="text-ink-faint text-xs">筛选：</span>
    {(["all", "added", "removed", "changed"] as const).map((kind) => (
      <SelectChip
        key={kind}
        onClick={() => {
          onKindFilterChange(kind);
        }}
        selected={kindFilter === kind}
        shape="pill"
      >
        {kind === "all" ? "全部" : kind === "added" ? "新增" : kind === "removed" ? "删除" : "改动"}
      </SelectChip>
    ))}
    {nodeTypes.length > 0 && (
      <SelectMenu
        className="w-auto min-w-28 gap-x-1 rounded-full px-2 py-1 text-xs"
        labels={nodeTypes.reduce<Record<string, string>>(
          (acc, t) => {
            acc[t] = t;
            return acc;
          },
          { all: "全部节点类型" },
        )}
        onChange={onNodeTypeFilterChange}
        options={["all", ...nodeTypes]}
        popoverMinWidth={180}
        value={nodeTypeFilter}
      />
    )}
    <div className="ml-auto flex gap-1">
      <Button onClick={onCopySummary} size="sm" variant="outline">
        <Copy aria-hidden="true" data-icon="inline-start" size={12} />
        {copyMsg ?? "复制摘要"}
      </Button>
      <Button
        onClick={() => {
          downloadText(JSON.stringify(diff, null, 2), "workflow-diff.json", "application/json");
        }}
        size="sm"
        variant="outline"
      >
        <Download aria-hidden="true" data-icon="inline-start" size={12} />
        导出 JSON
      </Button>
    </div>
  </div>
);

/** 差异结果手风琴：节点改动 / 顶层连线 / 对外参数 / 原始文件四组。 */
export const DiffResultAccordion = ({
  fileDiff,
  filtered,
  metaDiff,
  selfMeta,
  target,
}: {
  fileDiff: WorkflowFileDiff | null | undefined;
  filtered: FilteredDiff;
  metaDiff: WorkflowDiffMeta | null | undefined;
  selfMeta: DiffSelfMeta | undefined;
  target: Target | null | undefined;
}) => (
  <Accordion
    className="flex flex-col gap-2"
    defaultValue={["nodes", "links", "paramDiff"]}
    multiple
  >
    <AccordionItem
      className="border-border-subtle bg-canvas-base rounded-lg border not-last:border-b-0"
      value="nodes"
    >
      <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
        <span className="text-ink-strong text-xs font-medium">节点改动</span>
        <span className="text-ink-faint text-2xs tabular-nums">
          新增 {filtered.added.length} · 删除 {filtered.removed.length} · 改动{" "}
          {filtered.changed.length}
        </span>
      </AccordionTrigger>
      <AccordionContent className="px-3">
        <WorkflowNodeChanges
          added={filtered.added}
          changed={filtered.changed}
          removed={filtered.removed}
        />
      </AccordionContent>
    </AccordionItem>
    <AccordionItem
      className="border-border-subtle bg-canvas-base rounded-lg border not-last:border-b-0"
      value="links"
    >
      <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
        <span className="text-ink-strong text-xs font-medium">顶层连线差异</span>
        <span className="text-ink-faint text-2xs tabular-nums">{filtered.linkChanges.length}</span>
      </AccordionTrigger>
      <AccordionContent className="flex flex-col gap-1 px-3">
        {filtered.linkChanges.map((link) => (
          <p className="text-ink-faint text-xs" key={`${String(link.id)}-${link.kind}`}>
            {String(link.id)} {link.kind}
            {link.before === undefined ? "" : ` · 前: ${JSON.stringify(link.before)}`}
            {link.after === undefined ? "" : ` · 后: ${JSON.stringify(link.after)}`}
          </p>
        ))}
        {filtered.linkChanges.length === 0 && (
          <p className="text-ink-faint text-xs">无顶层连线差异。</p>
        )}
      </AccordionContent>
    </AccordionItem>
    {metaDiff !== undefined && metaDiff !== null && selfMeta !== undefined && (
      <WorkflowParamDiffSection metaDiff={metaDiff} selfMeta={selfMeta} target={target} />
    )}
    {fileDiff !== undefined && fileDiff !== null && (
      <AccordionItem
        className="border-border-subtle bg-canvas-base rounded-lg border not-last:border-b-0"
        value="file"
      >
        <AccordionTrigger className={SECTION_TRIGGER_CLASS}>
          <span className="text-ink-strong text-xs font-medium">文件差异（原始 JSON）</span>
          <span className="text-ink-faint text-2xs tabular-nums">
            {fileDiff.identical
              ? "两份一致"
              : fileDiff.tooLarge
                ? "文件过大未计算"
                : `${String(fileDiff.hunks.length)} 个 hunk`}
          </span>
        </AccordionTrigger>
        <AccordionContent className="px-3">
          <WorkflowFileDiffSplit
            compareLabel={
              target === null || target === undefined
                ? "对比文件"
                : `${target.name}（${SOURCE_LABELS[target.source]}）`
            }
            fileDiff={fileDiff}
          />
        </AccordionContent>
      </AccordionItem>
    )}
  </Accordion>
);
