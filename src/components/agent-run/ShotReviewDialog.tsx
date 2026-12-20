"use client";

// 分镜镜头「AI 评审」弹窗（Phase 8 · P8-1b + 人工侧 #2480）。
// 纯展示壳：打开即评审该镜头（走 useShotReview）；不合格给「抽卡」与
// 「改提示词重生成」两出口（#5985 后都是 outline，不再是实心——实心是人工「通过」）。
// 人工侧（#2480）：人工裁决（优先于 AI，唯一实心「通过」）+ 0~5 星人评分 +
// 顶部只读校准读数。浮层用官方 ui/dialog（P9 不自绘模态）。
import { useEffect, useRef, useState } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Button } from "~/components/ui/button";
import { Badge } from "~/components/ui/badge";
import { Skeleton } from "~/components/ui/skeleton";
import { HumanVerdictRow } from "~/components/workshop/HumanVerdictRow";
import { displayValue } from "~/lib/display-value";
import { fixed } from "~/lib/number-format";
import { fetchReviewCalibration } from "~/lib/production/run-client";
import type { CalibrationReport } from "~/lib/production/review-calibration";

import { useShotReview } from "./hooks/use-shot-review";

export type ShotReviewDialogProps = {
  onOpenChange: (open: boolean) => void;
  /** 重生成成功后的回调（调用方据此刷新镜头列表）。 */
  onRegenerated?: () => void;
  open: boolean;
  /** 所属项目 id（评审 / 重生成的落库锚点）。 */
  projectId: string;
  /** 被评审的镜头（id = 统一项目的 production shot id）。 */
  shot: { id: string; name: string };
};

export const ShotReviewDialog = ({
  open,
  onOpenChange,
  projectId,
  shot,
  onRegenerated,
}: ShotReviewDialogProps) => {
  const review = useShotReview(projectId, onRegenerated);
  /* `review` 是 controller 对象（每次渲染都是新引用），只有它的 `review` 函数要进
   * effect —— 用最新值 ref 承接，触发点仍是「打开 / 换镜头」（ISSUE #6444：原先靠
   * `oxlint-disable` 表达这条隐式契约）。 */
  const reviewFnRef = useRef(review.review);
  useEffect(() => {
    reviewFnRef.current = review.review;
  });

  /* 每次打开（或切到别的镜头）都重新评一次 —— 内容可能已被用户改过，旧判定不作数。 */
  useEffect(() => {
    if (!open) {
      return;
    }
    void reviewFnRef.current(shot.id);
    // 依赖只认「打开」与「目标镜头」；评审本身有作废守卫。
  }, [open, shot.id]);

  const { verdict, reviewing, regenerating, error } = review;
  const busy = reviewing || regenerating;

  /* 校准读数（只读）：弹窗打开时拉一次本项目的「人评 ⇄ AI 评分」偏差。 */
  const [calibration, setCalibration] = useState<CalibrationReport | null>(null);
  useEffect(() => {
    if (!open || !projectId) {
      return;
    }
    let alive = true;
    fetchReviewCalibration(projectId)
      .then((r) => {
        if (alive) {
          setCalibration(r);
        }
      })
      .catch(() => {
        /* 读数是点缀，拉不到就静默（不打断评审主流程）。 */
      });
    return () => {
      alive = false;
    };
  }, [open, projectId]);

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>镜头评审 · {shot.name}</DialogTitle>
          <DialogDescription>先看 AI 质检意见，最终由你拍板。</DialogDescription>
        </DialogHeader>

        {calibration && calibration.samples > 0 && (
          <p className="text-ink-fainter text-2xs">
            校准读数：{calibration.samples} 个镜头人评过 · AI 均分{" "}
            {displayValue(fixed(calibration.aiMeanAvg ?? 0, 1))} vs 人评{" "}
            {displayValue(fixed(calibration.humanAvg ?? 0, 1))} · 判定一致率{" "}
            {Math.round((calibration.decisionAgreement ?? 0) * 100)}%
          </p>
        )}

        {/* 与下方「人工裁决」并列为两块（#5985 P1）：AI 只是参考，人拍板才是主操作
            （「通过」已在 HumanVerdictRow 里升为这一屏唯一实心）。 */}
        <p className="text-ink-faint text-xs">AI 质检意见</p>
        <div className="flex min-h-24 flex-col gap-3">
          {reviewing ? (
            /* 加载态与结果同形（#5985 P3）：状态徽标骨架 + 两行占位，不再一句「正在评审…」。 */
            <div className="flex flex-col gap-2">
              <Skeleton className="bg-muted h-5 w-28 rounded-md" />
              <Skeleton className="bg-muted h-3.5 w-full" />
              <Skeleton className="bg-muted h-3.5 w-4/5" />
            </div>
          ) : error ? (
            /* 错误就地给「为什么 + 怎么重试」（#5985 P3）：块内直接放「重新评审」，
               不再把 error 原样丢一行、把重试藏在页脚。 */
            <div className="flex flex-col items-start gap-2" data-testid="shot-review-error">
              <p className="text-destructive text-sm">
                评审失败：{error}。检查该镜画面 / 提示词后点「重新评审」。
              </p>
              <Button
                disabled={busy}
                onClick={() => {
                  void review.review(shot.id);
                }}
                size="sm"
                variant="outline"
              >
                重新评审
              </Button>
            </div>
          ) : verdict ? (
            <>
              <div className="flex items-center gap-2">
                {/* 状态徽标走 `ui/badge` 的 tone 轴（#6108）：与消息中心等处的
                    徽章同形，不再手写胶囊。 */}
                <Badge size="pill-sm" tone={verdict.pass ? "success" : "danger"}>
                  {verdict.pass ? "评审通过" : "不合格"}
                </Badge>
                {verdict.issues.length > 0 && (
                  <span className="text-ink-fainter text-xs">{verdict.issues.length} 处待改进</span>
                )}
              </div>

              {verdict.issues.length > 0 && (
                <ul className="text-ink-strong flex list-disc flex-col gap-1 pl-5 text-sm">
                  {verdict.issues.map((issue, index) => (
                    <li key={index}>{issue}</li>
                  ))}
                </ul>
              )}

              {verdict.suggestion && (
                <p className="text-ink-fainter text-sm">建议：{verdict.suggestion}</p>
              )}
            </>
          ) : (
            <p className="text-ink-fainter text-sm">尚无评审结果，点「重新评审」开始。</p>
          )}
        </div>

        <HumanVerdictRow
          disabled={busy}
          onRatingChange={(rating) => review.setRating(shot.id, rating)}
          onSubmit={(pass, note) => review.submitVerdict(shot.id, pass, note)}
          verdict={review.humanVerdict}
        />

        <DialogFooter className="gap-2">
          <Button
            disabled={busy}
            onClick={() => {
              void review.review(shot.id);
            }}
            size="sm"
            variant="outline"
          >
            重新评审
          </Button>
          {/* 不合格才给重生成出口；通过时只保留重新评审。 */}
          {verdict && !verdict.pass && (
            <>
              <Button
                disabled={busy}
                onClick={() => {
                  void review.regenerate(shot.id, "gacha");
                }}
                size="sm"
                variant="outline"
              >
                {regenerating ? "处理中…" : "抽卡重生成"}
              </Button>
              <Button
                disabled={busy}
                onClick={() => {
                  void review.regenerate(shot.id, "reprompt");
                }}
                size="sm"
                variant="outline"
              >
                {regenerating ? "处理中…" : "改提示词重生成"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
