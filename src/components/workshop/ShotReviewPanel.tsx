"use client";

// 帧级评审面板（ISSUE #5502）：纯展示 + 组合 ui/ 基元，所有写入走 controller。

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { SelectMenu } from "~/components/ui/select-menu";
import { Textarea } from "~/components/ui/textarea";
import { downloadText } from "~/lib/browser-io";
import { textHandler } from "~/lib/form-props";
import {
  REJECTION_REASONS,
  VERDICT_LABEL,
  hasAnchor,
  openAnnotationCount,
  type ReviewAnchor,
  type ShotReviewVerdict,
} from "~/lib/workshop/shot-review";
import type { Shot } from "~/lib/workshop/types";
import { shotLabel } from "~/lib/workshop/shot-label";
import type { ShotReviewController } from "./hooks/use-shot-review";

type Props = {
  c: ShotReviewController;
  onSelect: (id: string) => void;
  selectedId: string | null;
  shots: Array<Shot>;
};

function anchorLabel(anchor: ReviewAnchor): string {
  if (typeof anchor.frame === "number") {
    return `帧 ${anchor.frame}`;
  }
  if (anchor.timecode !== undefined && anchor.timecode.trim() !== "") {
    return anchor.timecode;
  }
  return "全镜";
}

const VERDICTS: Array<{ id: ShotReviewVerdict; label: string }> = [
  { id: "approved", label: "通过" },
  { id: "rejected", label: "驳回" },
  { id: "rework", label: "返修" },
];

export const ShotReviewPanel = ({ c, onSelect, selectedId, shots }: Props) => {
  const [body, setBody] = useState("");
  const [reasonCode, setReasonCode] = useState<string>("consistency");
  const [reason, setReason] = useState("");
  const [frame, setFrame] = useState("");
  const [timecode, setTimecode] = useState("");
  const [dialogue, setDialogue] = useState("");
  const [error, setError] = useState("");

  const anchorOf = (): ReviewAnchor => {
    const parsedFrame = Number(frame);
    const anchor: ReviewAnchor = {};
    if (frame.trim() !== "" && Number.isInteger(parsedFrame) && parsedFrame >= 0) {
      anchor.frame = parsedFrame;
    }
    if (timecode.trim() !== "") {
      anchor.timecode = timecode.trim();
    }
    if (dialogue.trim() !== "") {
      anchor.dialogue = dialogue.trim();
    }
    return anchor;
  };

  const labels = Object.fromEntries(
    shots.map((shot) => [
      shot.id,
      `${typeof shot.index === "number" ? `镜 ${shotLabel(shot.index)}` : shot.id} · ${shot.description || shot.prompt || "（空镜头）"}`.slice(
        0,
        60,
      ),
    ]),
  );

  return (
    <section aria-label="帧级评审" className="border-border-subtle bg-subtle rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="u-title text-sm">帧级评审</h4>
        <span className="text-ink-muted text-xs">
          {VERDICT_LABEL[c.review.verdict]} · 未决批注 {openAnnotationCount(c.review)}
        </span>
        <div className="ml-auto flex gap-1.5">
          {VERDICTS.map((item) => (
            <Button
              className="h-auto rounded-md px-2 py-1 text-xs"
              key={item.id}
              onClick={() => {
                setError(
                  c.decide({ decidedBy: "本机", reason, reasonCode, verdict: item.id }) ?? "",
                );
              }}
              size="xs"
              variant={item.id === "approved" ? "primary" : "outline"}
            >
              {item.label}
            </Button>
          ))}
          <Button
            className="h-auto rounded-md px-2 py-1 text-xs"
            onClick={() => {
              downloadText(
                c.reportCsv(),
                `shot-review-${new Date().toISOString().slice(0, 10)}.csv`,
                "text/plain;charset=utf-8",
              );
            }}
            size="xs"
            variant="ghost"
          >
            导出报告
          </Button>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <SelectMenu
          className="w-auto min-w-48"
          labels={labels}
          onChange={(value) => {
            onSelect(value);
          }}
          options={shots.map((shot) => shot.id)}
          value={selectedId ?? ""}
        />
        <Input
          className="w-20"
          onChange={textHandler(setFrame)}
          placeholder="帧号"
          type="number"
          value={frame}
        />
        <Input
          className="w-24"
          onChange={textHandler(setTimecode)}
          placeholder="时间码"
          value={timecode}
        />
        <Input
          className="min-w-40 flex-1"
          onChange={textHandler(setDialogue)}
          placeholder="关联台词"
          value={dialogue}
        />
      </div>

      <div className="mt-2 flex flex-wrap gap-2">
        <SelectMenu
          className="w-auto min-w-40"
          labels={Object.fromEntries(REJECTION_REASONS.map((r) => [r.code, r.label]))}
          onChange={(value) => {
            setReasonCode(value);
          }}
          options={REJECTION_REASONS.map((r) => r.code)}
          value={reasonCode}
        />
        <Input
          className="min-w-48 flex-1"
          onChange={textHandler(setReason)}
          placeholder="驳回 / 返修原因（必填）"
          value={reason}
        />
      </div>

      <div className="mt-2 flex gap-2">
        <Textarea
          className="min-h-16 flex-1"
          onChange={textHandler(setBody)}
          placeholder="批注内容：圈点的问题、要改什么、落到哪一帧"
          value={body}
        />
        <Button
          className="h-auto shrink-0 rounded-md px-3 py-1.5 text-xs"
          disabled={body.trim() === ""}
          onClick={() => {
            const anchor = anchorOf();
            c.add({
              anchor: hasAnchor(anchor) ? anchor : undefined,
              assignee: undefined,
              body: body.trim(),
              reasonCode,
            });
            setBody("");
            setFrame("");
            setTimecode("");
            setDialogue("");
          }}
          size="xs"
        >
          加批注
        </Button>
      </div>

      {error !== "" && <p className="text-destructive mt-2 text-xs">{error}</p>}

      {c.annotations.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1.5">
          {c.annotations.map((item) => (
            <li
              className="border-border flex flex-wrap items-center gap-2 border-b py-1.5 text-xs"
              key={item.id}
            >
              <span className="text-ink-muted">
                {anchorLabel(item.anchor)}
                {item.anchor.dialogue !== undefined && ` · ${item.anchor.dialogue}`}
              </span>
              <span className="min-w-0 flex-1">{item.body}</span>
              <span className="text-ink-muted">{item.author}</span>
              <Button
                className="h-auto rounded px-2 py-0.5 text-xs"
                onClick={() => {
                  c.resolve(item.id, item.status === "open" ? "resolved" : "open");
                }}
                size="xs"
                variant="ghost"
              >
                {item.status === "open" ? "标已处理" : "重开"}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
