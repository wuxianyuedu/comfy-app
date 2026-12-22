"use client";

// 剧本「AI 评审 / 定向改写」控制 hook（FR-QA-07 ④ · #2478）。承载判定、分数曲线
// 与在途态，IO 走 run-client（不碰 vanillaApi，§17），在途守卫与忙碌位收在
// `use-review-run`（与角色卡评审共用同一份骨架）。改写成功后把新剧本交回调用方
// 再自动复评一轮 ——「评审 → 改写 → 复评」闭环在界面侧一次点击走完。
import { useCallback, useState } from "react";

import { useBusyAction } from "~/components/ui/use-busy-action";
import { reviewScript, reviseScript } from "~/lib/production/run-client";
import type { ReviewVerdict } from "~/lib/production/review-types";

import { useReviewRun } from "./use-review-run";

export type ScriptReviewController = {
  error: string;
  /** 完整分数曲线（旧→新含本轮）；还没评过 → 空数组。 */
  history: Array<ReviewVerdict>;
  review: () => Promise<void>;
  reviewing: boolean;
  revise: () => Promise<void>;
  revising: boolean;
  verdict: ReviewVerdict | null;
};

export function useScriptReview(
  projectId: string,
  onScriptRevised: (markdown: string) => void,
): ScriptReviewController {
  const [verdict, setVerdict] = useState<ReviewVerdict | null>(null);
  const [history, setHistory] = useState<Array<ReviewVerdict>>([]);
  const reviseBusy = useBusyAction();
  const { error, reviewing, run, runWith } = useReviewRun();

  const review = useCallback(async () => {
    await run({
      action: () => reviewScript(projectId),
      failureText: "评审失败",
      onSuccess: (outcome) => {
        setVerdict(outcome.verdict);
        setHistory(outcome.history);
      },
      projectId,
    });
  }, [projectId, run]);

  const revise = useCallback(async () => {
    await runWith(reviseBusy, {
      action: () => reviseScript(projectId),
      afterSuccess: review,
      failureText: "改写失败",
      onSuccess: (markdown) => {
        // 剧本已变：编辑器 / 预览切到新版，旧判定不再作数（下一轮评审重出）。
        onScriptRevised(markdown);
        setVerdict(null);
        setHistory([]);
      },
      projectId,
    });
  }, [projectId, reviseBusy, onScriptRevised, review, runWith]);

  return {
    verdict,
    history,
    reviewing,
    revising: reviseBusy.busy,
    error,
    review,
    revise,
  };
}
