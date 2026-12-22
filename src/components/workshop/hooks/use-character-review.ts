"use client";

// 角色卡「AI 评审」控制 hook（Phase 8 · P8-1b 续）。只做「评审 + 重新评审」：
// 角色卡可直接编辑，不合格的修法是改字段再用「定妆照」重出（不像镜头有独立重生成
// 端点）。IO 走 `run-client.reviewCharacter`（视图/hook 不碰 vanillaApi，§17），
// 在途守卫与忙碌位收在 `use-review-run`（与剧本评审共用同一份骨架）。
import { useCallback, useState } from "react";

import { reviewCharacter } from "~/lib/production/run-client";
import type { ReviewVerdict } from "~/lib/production/review-types";

import { useReviewRun } from "./use-review-run";

export type CharacterReviewController = {
  error: string;
  reset: () => void;
  review: (characterId: string) => Promise<void>;
  reviewing: boolean;
  verdict: ReviewVerdict | null;
};

export function useCharacterReview(projectId: string): CharacterReviewController {
  const [verdict, setVerdict] = useState<ReviewVerdict | null>(null);
  const { clearError, error, reviewing, run } = useReviewRun();

  const review = useCallback(
    async (characterId: string) => {
      await run({
        action: () => reviewCharacter(projectId, characterId),
        failureText: "评审失败",
        onFailure: () => {
          setVerdict(null);
        },
        onSuccess: setVerdict,
        projectId,
      });
    },
    [projectId, run],
  );

  const reset = useCallback(() => {
    setVerdict(null);
    clearError();
  }, [clearError]);

  return {
    verdict,
    reviewing,
    error,
    review,
    reset,
  };
}
