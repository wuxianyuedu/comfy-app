"use client";

/** 两份工作流的结构化差异视图（ISSUE #5339 / #5634 / #5734 / #6246）。 */
import { useMemo, useState } from "react";
import { Copy, Download } from "lucide-react";

import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "~/components/ui/accordion";
import { Button } from "~/components/ui/button";
import { SelectChip } from "~/components/ui/select-chip";
import { SelectMenu } from "~/components/ui/select-menu";
import { copyFailureText, useCopyFeedback } from "~/components/ui/use-copy-feedback";
import { downloadText } from "~/lib/browser-io";
import { uniqueSorted } from "~/lib/ordered-set";
import type { WorkflowFileDiff } from "~/lib/workflow/workflow-file-diff";
import type { WorkflowIOMap } from "~/lib/workflow/workflow-io-types";
import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";
import type { RouterOutputs } from "~/trpc/react";

import { SOURCE_LABELS } from "../workflow-library-config";
import { WorkflowFileDiffSplit } from "./WorkflowFileDiffSplit";
import { WorkflowNodeChanges } from "./WorkflowNodeChanges";
import {
  metaSummaryOf,
  WorkflowDiskMetaNote,
  SECTION_TRIGGER_CLASS,
  type WorkflowDiffMeta,
} from "./WorkflowMetaChanges";
import { WorkflowParamDiffSection } from "./WorkflowParamDiffSection";

type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;
type Target = NonNullable<RouterOutputs["workflow"]["diff"]["target"]>;
type Variant = NonNullable<RouterOutputs["workflow"]["diff"]["variants"]>[number];
type KindFilter = "all" | "added" | "removed" | "changed";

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
  /** 磁盘行相对库里快照有改动时，多给一个「磁盘当前内容」对比目标（#6314）。 */
  diskDirty?: boolean;
  /** 对比磁盘当前内容时的读数说明（丢失 / 已一致）；正常有差异时为 null。 */
  diskNote?: string | null;
  error: string | null;
  /** 两份 RAW 的文件级统一 diff（#6227）；旧装配不传时整块不渲染。 */
  fileDiff?: WorkflowFileDiff | null;
  loading: boolean;
  /** 应用侧元数据差异（连线 / 模式 / 参数整行配置）；旧装配不传时整块不渲染。 */
  metaDiff?: WorkflowDiffMeta | null;
  onTargetChange: (id: string | undefined) => void;
  /** 原版（当前行）侧的对外参数配置 + id / 名，喂「对外参数对比」的只读画布。 */
  selfMeta?: {
    defaultMode: string | null;
    id?: string;
    io: WorkflowIOMap | null | undefined;
    modes: ReadonlyArray<string>;
    name?: string;
    paramMap: unknown;
  };
  /**
   * 选中目标那一行在**别处**被改写过（例如「同步」刚落库，ISSUE #6354）：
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

  const nodeTypes = useMemo(() => {
    if (!diff) {
      return [];
    }
    const set = new Set<string>();
    for (const node of diff.added) {
      if (node.type) {
        set.add(node.type);
      }
    }
    for (const node of diff.removed) {
      if (node.type) {
        set.add(node.type);
      }
    }
    for (const node of diff.changed) {
      for (const type of [node.beforeType, node.afterType]) {
        if (type) {
          set.add(type);
        }
      }
    }
    return uniqueSorted([...set]);
  }, [diff]);

  const filtered = useMemo(() => {
    if (!diff) {
      return null;
    }
    const typeMatch = (type?: string, beforeType?: string, afterType?: string) => {
      if (nodeTypeFilter === "all") {
        return true;
      }
      return (
        type === nodeTypeFilter || beforeType === nodeTypeFilter || afterType === nodeTypeFilter
      );
    };
    const keep = (kind: KindFilter) => kindFilter === "all" || kindFilter === kind;
    return {
      added: keep("added") ? diff.added.filter((n) => typeMatch(n.type)) : [],
      removed: keep("removed") ? diff.removed.filter((n) => typeMatch(n.type)) : [],
      changed: keep("changed")
        ? diff.changed.filter((n) => typeMatch(undefined, n.beforeType, n.afterType))
        : [],
      linkChanges: diff.linkChanges,
    };
  }, [diff, kindFilter, nodeTypeFilter]);

  const summaryText = useMemo(() => {
    if (!diff || !target) {
      return "";
    }
    const lines = [
      `目标：${target.name}（${SOURCE_LABELS[target.source]}）`,
      `节点：新增 ${diff.added.length} · 删除 ${diff.removed.length} · 改动 ${diff.changed.length}`,
      `顶层连线差异：${diff.linkChanges.length}`,
      ...(metaDiff === undefined || metaDiff === null ? [] : [metaSummaryOf(metaDiff)]),
      ...(fileDiff !== undefined && fileDiff !== null
        ? [
            `文件差异：${fileDiff.identical ? "两份一致" : fileDiff.tooLarge ? "文件过大未计算" : `${String(fileDiff.hunks.length)} 个 hunk`}`,
          ]
        : []),
      ...diff.added.map((n) => `+ ${n.title ?? n.id}${n.type === undefined ? "" : ` (${n.type})`}`),
      ...diff.removed.map(
        (n) => `- ${n.title ?? n.id}${n.type === undefined ? "" : ` (${n.type})`}`,
      ),
      ...diff.changed.map(
        (n) =>
          `~ ${n.titleAfter ?? n.titleBefore ?? n.id}${n.afterType === undefined ? "" : ` (${n.afterType})`}`,
      ),
    ];
    return lines.join("\n");
  }, [diff, fileDiff, metaDiff, target]);

  return (
    <div className="flex flex-col gap-4">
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
            {/* 磁盘行有改动时，先给「磁盘当前内容」这一目标：同步前就能看清改了哪些（#6314）。 */}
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
        {/* 「磁盘当前内容」只比 RAW：元数据住在库里，磁盘文件不带（判据见组件注释）。 */}
        {target?.id === DISK_CURRENT_TARGET_ID && (metaDiff === undefined || metaDiff === null) && (
          <WorkflowDiskMetaNote />
        )}
      </div>

      {error !== null && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
      {/* ISSUE #6354：对比目标那一行刚被改写（同步落库）时，下面这份差异是改写
          之前算的 —— 与其让用户对着旧数字以为「同步没生效」，不如直说并给出动作。
          反方向的旧读数（磁盘行刚同步、dirty 已翻回 false 却还挂着「未同步」chip）
          由调用方在 `diskDirty` 上做归一，两边合起来，界面不会自相矛盾。 */}
      {stale && (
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
      )}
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
      {diff !== undefined && diff !== null && filtered !== null && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-ink-faint text-xs">筛选：</span>
            {(["all", "added", "removed", "changed"] as const).map((kind) => (
              <SelectChip
                key={kind}
                onClick={() => {
                  setKindFilter(kind);
                }}
                selected={kindFilter === kind}
                shape="pill"
              >
                {kind === "all"
                  ? "全部"
                  : kind === "added"
                    ? "新增"
                    : kind === "removed"
                      ? "删除"
                      : "改动"}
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
                onChange={setNodeTypeFilter}
                options={["all", ...nodeTypes]}
                popoverMinWidth={180}
                value={nodeTypeFilter}
              />
            )}
            <div className="ml-auto flex gap-1">
              <Button
                onClick={() => {
                  setCopyMsg(null);
                  copySummary(summaryText);
                }}
                size="sm"
                variant="outline"
              >
                <Copy aria-hidden="true" data-icon="inline-start" size={12} />
                {copyMsg ?? "复制摘要"}
              </Button>
              <Button
                onClick={() => {
                  downloadText(
                    JSON.stringify(diff, null, 2),
                    "workflow-diff.json",
                    "application/json",
                  );
                }}
                size="sm"
                variant="outline"
              >
                <Download aria-hidden="true" data-icon="inline-start" size={12} />
                导出 JSON
              </Button>
            </div>
          </div>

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
                <span className="text-ink-faint text-2xs tabular-nums">
                  {filtered.linkChanges.length}
                </span>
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
        </>
      )}
    </div>
  );
};
