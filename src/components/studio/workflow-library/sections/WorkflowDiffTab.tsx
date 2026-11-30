"use client";

/** 两份工作流的结构化差异视图（ISSUE #5339）：只渲染服务端算好的稀疏结果。 */
import { useState } from "react";

import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "~/components/ui/accordion";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import type { RouterOutputs } from "~/trpc/react";

type Diff = NonNullable<RouterOutputs["workflow"]["diff"]["diff"]>;

export function WorkflowDiffTab({
  diff,
  target,
  error,
  loading,
  onTargetChange,
}: {
  diff: Diff | null | undefined;
  error: string | null;
  loading: boolean;
  onTargetChange: (id: string | undefined) => void;
  target: { id: string; name: string; source: string } | null | undefined;
}) {
  const [draft, setDraft] = useState("");
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-ink-muted text-xs">对比目标工作流 id（留空 = 同名在线稳定版）</p>
        <Input
          aria-label="对比目标 id"
          className="w-72"
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          placeholder="留空自动找同名在线行"
          value={draft}
        />
        <Button
          onClick={() => {
            onTargetChange(draft.trim() === "" ? undefined : draft.trim());
          }}
          size="xs"
          variant="outline"
        >
          应用
        </Button>
        {target !== null && target !== undefined && (
          <span className="text-ink-faint text-xs">
            对比：{target.name}（
            {target.source === "official" ? "官方" : target.source === "cloud" ? "云端" : "磁盘"}）
          </span>
        )}
      </div>

      {error !== null && <p className="text-destructive text-xs">{error}</p>}
      {loading && <p className="text-ink-muted text-xs">读取差异中…</p>}
      {!loading && diff === null && (
        <p className="text-ink-muted text-xs">没有可对比的目标（当前行没有同名在线稳定版）。</p>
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
