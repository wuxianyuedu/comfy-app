"use client";

import { Hint } from "~/components/ui/hint";
import { Icon } from "~/components/ui/icon";
import { Button } from "~/components/ui/button";
import { useCopyFeedback } from "~/components/ui/use-copy-feedback";
import type { CanvasNodeData, NodeKind } from "~/lib/project-canvas/canvas-types";
import { NodeChip, StatusBadge } from "./CanvasNodePrimitives";

export const ResultCardText = ({
  displayName,
  kind,
  onReplace,
  status,
  text,
}: {
  displayName: string;
  kind: NodeKind;
  onReplace: () => void;
  status: CanvasNodeData["status"];
  text?: string | undefined;
}) => {
  /* 「复制文本」的失败**显式静默**：产出文本就在下面的只读块里印着，
   * 用户能直接手动选中复制（规范 16 §16.2.4.43）。 */
  const copyResult = useCopyFeedback({ onFailure: "silent" });
  return (
    <div className="nodrag nopan border-border-strong bg-subtle relative mt-2 overflow-hidden rounded-xl border">
      {/* 头部 —— 左上：类型字符 + 名字；右上：状态徽标 */}
      <div className="border-border-strong bg-canvas-deep flex items-center justify-between border-b px-2.5 py-1.5">
        <NodeChip kind={kind} name={displayName} size="sm" />
        <StatusBadge status={status} />
      </div>
      {/* 工具条：只保留真实可用的动作（复制文本），不再画无行为的占位按钮。 */}
      <div className="border-border-strong bg-canvas-deep flex items-center justify-center gap-1 border-b px-2 py-1.5">
        <Hint label="复制文本">
          <Button
            className="text-ink-soft hover:bg-subtle text-2xs h-auto rounded-md px-2 py-1 font-normal"
            onClick={() => {
              if (text !== undefined && text !== "") {
                copyResult(text);
              }
            }}
            variant="ghost"
          >
            <Icon className="mr-1" data-icon="inline-start" name="files" size={11} />
            复制文本
          </Button>
        </Hint>
      </div>
      <div className="text-ink-bright max-h-56 overflow-auto p-3 text-xs leading-relaxed">
        {text !== undefined && text !== "" ? (
          text
        ) : (
          <span className="text-ink-muted">尚无文本输出</span>
        )}
      </div>
      <div className="border-border-strong flex items-center justify-center border-t py-2">
        <Button
          className="bg-canvas-deep text-ink-bright ring-border-strong hover:bg-surface-2 text-2xs flex h-auto items-center gap-1.5 rounded-full px-3 py-1.5 font-normal ring-1"
          onClick={onReplace}
          variant="outline"
        >
          <Icon data-icon="inline-start" name="refresh" size={11} />
          替换
        </Button>
      </div>
    </div>
  );
};
