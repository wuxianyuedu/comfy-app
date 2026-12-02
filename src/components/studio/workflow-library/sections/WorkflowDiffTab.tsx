"use client";

/** 两份工作流的结构化差异视图（ISSUE #5339 / #5634）：只渲染服务端算好的稀疏结果。
 *  对比主场景是**同名变体**（磁盘 / 官方 / 云端）：目标由同名版本横排切换，
 *  不再要求用户手输 id。 */
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "~/components/ui/accordion";
import { SelectChip } from "~/components/ui/select-chip";
import type { RouterOutputs } from "~/trpc/react";

import { SOURCE_LABELS } from "../workflow-library-config";

type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;
type Target = NonNullable<RouterOutputs["workflow"]["diff"]["target"]>;
type Variant = NonNullable<RouterOutputs["workflow"]["diff"]["variants"]>[number];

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

      {error !== null && <p className="text-destructive text-xs">{error}</p>}
      {loading && <p className="text-ink-muted text-xs">读取差异中…</p>}
      {!loading && diff === null && variants !== undefined && variants.length > 0 && (
        <p className="text-ink-muted text-xs">没有可对比的目标（同名版本没有可读内容）。</p>
      )}
      {diff !== undefined && diff !== null && (
        <Accordion defaultValue={["nodes"]} multiple>
          <AccordionItem value="nodes">
            <AccordionTrigger className="text-sm">
              节点：新增 {diff.added.length} · 删除 {diff.removed.length} · 改动{" "}
              {diff.changed.length}
            </AccordionTrigger>
            <AccordionContent className="flex flex-col gap-2">
              {diff.added.map((node) => (
                <p className="text-ink-muted text-xs" key={`a-${node.id}`}>
                  + {node.id} {node.type ?? ""} {node.title ?? ""}
                </p>
              ))}
              {diff.removed.map((node) => (
                <p className="text-ink-muted text-xs" key={`r-${node.id}`}>
                  − {node.id} {node.type ?? ""} {node.title ?? ""}
                </p>
              ))}
              {diff.changed.map((node) => (
                <div className="border-border rounded-lg border p-2" key={`c-${node.id}`}>
                  <p className="text-ink-strong text-xs">
                    ~ {node.id}
                    {node.beforeType !== undefined && node.afterType !== undefined
                      ? ` · ${node.beforeType} → ${node.afterType}`
                      : ""}
                  </p>
                  {node.widgets.map((w) => (
                    <p className="text-ink-faint text-2xs" key={w.slot}>
                      {w.slot}: {String(w.before)} → {String(w.after)}
                    </p>
                  ))}
                  {node.links.map((link) => (
                    <p className="text-ink-faint text-2xs" key={`${link.id}-${link.kind}`}>
                      连线 {link.id} {link.kind}
                    </p>
                  ))}
                </div>
              ))}
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="links">
            <AccordionTrigger className="text-sm">
              顶层连线差异 {diff.linkChanges.length}
            </AccordionTrigger>
            <AccordionContent className="flex flex-col gap-1">
              {diff.linkChanges.map((link) => (
                <p className="text-ink-faint text-xs" key={`${link.id}-${link.kind}`}>
                  {link.id} {link.kind}
                </p>
              ))}
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      )}
    </div>
  );
}
