"use client";

// AI 评审状态分区内容体（ISSUE #5330）：把已有的 AI 判定 / 人工裁决 / 选型日志
// 聚到镜头检查器里，给人一眼看清「AI 做了什么、人拍了什么板」；一键裁决仍走既有弹窗。
// 纯展示 + 回调上抛，不发请求（网络在既有 useShotReview / RunControlBar 里）。

import { Alert } from "~/components/ui/alert";
import { Button } from "~/components/ui/button";
import { displayValue } from "~/lib/display-value";
import { asRecord } from "~/lib/is-record";
import { fixed } from "~/lib/number-format";
import {
  normalizeHumanVerdict,
  normalizeReviewVerdict,
  reviewScoreMean,
} from "~/lib/production/review-types";
import type { Shot } from "~/lib/workshop/types";

export type ShotAiReviewSectionProps = {
  /** 打开既有 AI 评审 / 人工裁决弹窗（复用 ShotReviewDialog，不在此重做裁决）。 */
  onOpenReview: () => void;
  shot: Shot;
};

/** 选型摘要（#5278）：只取可读字段，形状不对就不显示。 */
function selectionSummary(raw: unknown): string | null {
  const rec = asRecord(raw);
  if (rec === null) {
    return null;
  }
  const source = rec["source"];
  const workflowId = rec["workflowId"];
  if (typeof source !== "string" && typeof workflowId !== "string") {
    return null;
  }
  return `来源 ${displayValue(source, { fallback: "未记" })} · 工作流 ${displayValue(workflowId, { fallback: "未记" })}`;
}

export const ShotAiReviewSection = ({ onOpenReview, shot }: ShotAiReviewSectionProps) => {
  const rec = asRecord(shot);
  const verdict = normalizeReviewVerdict(rec?.["review"]);
  const human = normalizeHumanVerdict(rec?.["humanVerdict"]);
  const mean = verdict === null ? null : reviewScoreMean(verdict);
  const selection = selectionSummary(asRecord(shot.params)?.["selection"]);

  return (
    <div className="flex flex-col gap-2">
      <div className="text-2xs flex flex-wrap items-center gap-2">
        <span className="text-ink-muted">AI 判定</span>
        <span
          className={
            verdict === null ? "text-faint" : verdict.pass ? "text-success" : "text-destructive"
          }
        >
          {verdict === null ? "未评审" : verdict.pass ? "通过" : "未通过"}
        </span>
        {mean !== null && <span className="text-faint">均分 {displayValue(fixed(mean, 1))}</span>}
        <span className="text-ink-muted">人工裁决</span>
        <span
          className={
            human === null ? "text-faint" : human.pass ? "text-success" : "text-destructive"
          }
        >
          {human === null ? "未裁决" : human.pass ? "通过" : "否决"}
        </span>
      </div>
      {verdict !== null && verdict.issues.length > 0 && (
        <Alert className="text-2xs block rounded-md px-2 py-1" variant="warning">
          {verdict.issues.join("；")}
        </Alert>
      )}
      {selection !== null && <p className="text-faint text-3xs">选型：{selection}</p>}
      <Button
        className="h-auto self-start rounded-lg px-3 py-1.5"
        onClick={onOpenReview}
        size="xs"
        variant="secondary"
      >
        AI 评审 / 人工裁决（一键通过或否决）
      </Button>
    </div>
  );
};
