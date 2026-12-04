"use client";

/** 两份工作流的结构化差异视图（ISSUE #5339 / #5634 / #5734）。 */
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
import { isLongText, textLineDiff } from "~/lib/workflow/text-line-diff";
import { clampText } from "~/lib/text-clamp";
import type { RouterOutputs } from "~/trpc/react";

import { SOURCE_LABELS } from "../workflow-library-config";

type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;
type Target = NonNullable<RouterOutputs["workflow"]["diff"]["target"]>;
type Variant = NonNullable<RouterOutputs["workflow"]["diff"]["variants"]>[number];
type KindFilter = "all" | "added" | "removed" | "changed";

/** widget 值 → 可展示文本：字符串原样，其余走 JSON（避免 `[object Object]`）。 */
function displayWidgetValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined || value === null) {
    return "";
  }
  return JSON.stringify(value) ?? "";
}

/**
 * 一个 widget 值的前后差异（#5878）：短值沿用单行 `前 → 后`；长文本（如
 * MarkdownNote 的整段 markdown）走行级差异 —— 只列改动行与两行上下文，
 * 相同行折叠，避免把两段长文整串摊开让人逐字找不同。
 */
function WidgetValueDiff({
  after,
  before,
  slot,
}: {
  after: unknown;
  before: unknown;
  slot: string;
}) {
  if (!isLongText(before) && !isLongText(after)) {
    return (
      <p className="text-ink-faint text-2xs">
        {slot}: {clampText(displayWidgetValue(before), { maxLength: 120 })} →{" "}
        {clampText(displayWidgetValue(after), { maxLength: 120 })}
      </p>
    );
  }
  const d = textLineDiff(displayWidgetValue(before), displayWidgetValue(after));
  return (
    <div className="border-border-subtle bg-canvas-deep min-w-0 rounded-md border p-1.5">
      <p className="text-ink-muted text-2xs">
        {slot}: 行级差异{d.folded > 0 ? ` · 省略 ${d.folded} 行相同内容` : ""}
      </p>
      <div className="mt-1 flex flex-col gap-px font-mono">
        {d.rows.map((row, index) => (
          <p
            className={
              row.kind === "added"
                ? "text-success-strong"
                : row.kind === "removed"
                  ? "text-danger-strong"
                  : "text-ink-faint"
            }
            key={`${row.kind}-${index}`}
          >
            {row.kind === "added" ? "+ " : row.kind === "removed" ? "- " : "  "}
            {clampText(row.text, { maxLength: 200 })}
          </p>
        ))}
        {d.rows.length === 0 && <p className="text-ink-faint text-2xs">（归一化换行后内容一致）</p>}
      </div>
    </div>
  );
}

export function WorkflowDiffTab({
  diff,
  target,
  error,
  loading,
  onTargetChange,
  variants,
}: {
  diff: Diff | null | undefined;
  error: string | null;
  loading: boolean;
  onTargetChange: (id: string | undefined) => void;
  target: Target | null | undefined;
  variants: Array<Variant> | undefined;
}) {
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
      if (node.type) set.add(node.type);
    }
    for (const node of diff.removed) {
      if (node.type) set.add(node.type);
    }
    for (const node of diff.changed) {
      if (node.beforeType) set.add(node.beforeType);
      if (node.afterType) set.add(node.afterType);
    }
    return uniqueSorted([...set]);
  }, [diff]);

  const filtered = useMemo(() => {
    if (!diff) {
      return null;
    }
    const typeMatch = (type?: string, beforeType?: string, afterType?: string) => {
      if (nodeTypeFilter === "all") return true;
      return (
        type === nodeTypeFilter || beforeType === nodeTypeFilter || afterType === nodeTypeFilter
      );
    };
    return {
      added:
        kindFilter !== "all" && kindFilter !== "added"
          ? []
          : diff.added.filter((n) => typeMatch(n.type)),
      removed:
        kindFilter !== "all" && kindFilter !== "removed"
          ? []
          : diff.removed.filter((n) => typeMatch(n.type)),
      changed:
        kindFilter !== "all" && kindFilter !== "changed"
          ? []
          : diff.changed.filter((n) => typeMatch(undefined, n.beforeType, n.afterType)),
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
      ...diff.added.map((n) => `+ ${n.id} ${n.type ?? ""} ${n.title ?? ""}`),
      ...diff.removed.map((n) => `- ${n.id} ${n.type ?? ""} ${n.title ?? ""}`),
      ...diff.changed.map((n) => `~ ${n.id}`),
    ];
    return lines.join("\n");
  }, [diff, target]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <p className="text-ink-muted text-xs">同名工作流（磁盘 / 官方 / 云端）：</p>
        {variants === undefined ? (
          <p className="text-ink-faint text-xs">读取同名版本中…</p>
        ) : variants.length === 0 ? (
          <p className="text-ink-faint text-xs">
            没有其他同名版本可对比（同来源的副本不参与对比）。先把本地工作流转为官方 /
            云端，或在另一来源导入同名工作流。
          </p>
        ) : (
          <div aria-label="选择对比目标" className="flex flex-wrap gap-2" role="radiogroup">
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
      </div>

      {error !== null && (
        <p className="text-destructive text-xs" role="alert">
          {error}
        </p>
      )}
      {loading && (
        <p className="text-ink-muted text-xs" role="status">
          读取差异中…
        </p>
      )}
      {!loading && diff === null && variants !== undefined && variants.length > 0 && (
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

          <Accordion defaultValue={["nodes", "links"]} multiple>
            <AccordionItem value="nodes">
              <AccordionTrigger className="text-sm">
                节点：新增 {filtered.added.length} · 删除 {filtered.removed.length} · 改动{" "}
                {filtered.changed.length}
              </AccordionTrigger>
              <AccordionContent className="flex flex-col gap-2">
                {filtered.added.map((node) => (
                  <p className="text-ink-muted text-xs" key={`a-${node.id}`}>
                    + {node.id} {node.type ?? ""} {node.title ?? ""}
                  </p>
                ))}
                {filtered.removed.map((node) => (
                  <p className="text-ink-muted text-xs" key={`r-${node.id}`}>
                    − {node.id} {node.type ?? ""} {node.title ?? ""}
                  </p>
                ))}
                {filtered.changed.map((node) => (
                  <div className="border-border rounded-lg border p-2" key={`c-${node.id}`}>
                    <p className="text-ink-strong text-xs">
                      ~ {node.id}
                      {node.beforeType !== undefined && node.afterType !== undefined
                        ? ` · ${node.beforeType} → ${node.afterType}`
                        : ""}
                    </p>
                    {node.widgets.map((w) => (
                      <WidgetValueDiff
                        after={w.after}
                        before={w.before}
                        key={w.slot}
                        slot={w.slot}
                      />
                    ))}
                    {node.links.map((link) => (
                      <p className="text-ink-faint text-2xs" key={`${link.id}-${link.kind}`}>
                        连线 {String(link.id)} {link.kind}
                        {link.before === undefined ? "" : ` · 前: ${JSON.stringify(link.before)}`}
                        {link.after === undefined ? "" : ` · 后: ${JSON.stringify(link.after)}`}
                      </p>
                    ))}
                  </div>
                ))}
                {filtered.added.length === 0 &&
                  filtered.removed.length === 0 &&
                  filtered.changed.length === 0 && (
                    <p className="text-ink-faint text-xs">当前筛选下无节点差异。</p>
                  )}
              </AccordionContent>
            </AccordionItem>
            <AccordionItem value="links">
              <AccordionTrigger className="text-sm">
                顶层连线差异 {filtered.linkChanges.length}
              </AccordionTrigger>
              <AccordionContent className="flex flex-col gap-1">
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
          </Accordion>
        </>
      )}
    </div>
  );
}
