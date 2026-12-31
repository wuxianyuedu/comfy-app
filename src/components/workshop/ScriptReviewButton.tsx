"use client";

// 剧本「AI 评审 / 定向改写」入口 + 弹窗（FR-QA-07 ④ · #2478 + 人工侧 #2480）。
// 弹窗骨架在 `ReviewVerdictDialogButton`（§12.12 共享内核）；本壳装配剧本场景：
// 注入 rubric 维度名与分数曲线，并提供「按意见改写」（改写成功后交回编辑器并自动
// 复评一轮）。人工侧（#2480）：内嵌 `HumanVerdictRow` 直接拍板（人通过的剧本 AI
// 不再复评）。projectId 取自当前活跃项目（getActiveId，与工坊同源）。
import { useMemo, useState } from "react";

import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import { rubricFor } from "~/lib/production/review-rubrics";
import type { HumanVerdict } from "~/lib/production/review-types";
import { setScriptHumanVerdict } from "~/lib/production/run-client";
import { useToast } from "~/components/studio/panels/ToastProvider";

import { HumanVerdictRow } from "./HumanVerdictRow";
import { ReviewVerdictDialogButton } from "./ReviewVerdictDialogButton";
import { useScriptReview } from "./hooks/use-script-review";

export type ScriptReviewButtonProps = {
  /** 定向改写成功后把新剧本交回编辑器 / 预览（人机接力：人可接着手改）。 */
  onScriptRevised: (markdown: string) => void;
  /** 项目类型：`animation` 时维度名取动漫专属量表（与服务端选表同一条判据）。 */
  projectType?: string | undefined;
};

export const ScriptReviewButton = ({ onScriptRevised, projectType }: ScriptReviewButtonProps) => {
  const scopedProjectId = useScopedProjectId();
  const [fallbackProjectId] = useState<string>(() => getActiveId() ?? "");
  const projectId = scopedProjectId ?? fallbackProjectId;
  const review = useScriptReview(projectId, onScriptRevised);
  const toast = useToast();
  /** 本次会话内提交过的剧本人工裁决（落库返回值回显）。 */
  const [scriptVerdict, setScriptVerdict] = useState<HumanVerdict | null>(null);
  /** 剧本 rubric 的维度 key → 人读名（分数条展示用）；按项目类型取表，动画项目用动漫量表。 */
  const dimensionLabels = useMemo(() => {
    const rubric = rubricFor("script", projectType);
    return new Map((rubric?.dimensions ?? []).map((d) => [d.key, d.label]));
  }, [projectType]);

  return (
    <ReviewVerdictDialogButton
      busyText={review.revising ? "正在按意见改写…" : "正在评审…"}
      controller={{
        verdict: review.verdict,
        history: review.history,
        busy: review.reviewing || review.revising,
        error: review.error,
        review: () => review.review(),
        revise: () => review.revise(),
      }}
      description="由 AI 按评分量表给这份剧本打分；不合格可「按意见改写」定向打磨，旧版自动留档。"
      dimensionLabels={dimensionLabels}
      footerExtra={
        <HumanVerdictRow
          onSubmit={async (pass, note) => {
            const saved = await setScriptHumanVerdict(projectId, pass, note);
            setScriptVerdict(saved);
            toast.success(pass ? "已人工通过：剧本定稿" : "已人工否决：请修改后再评");
          }}
          verdict={scriptVerdict}
        />
      }
      label="AI 评审这份剧本"
      title="剧本评审"
    />
  );
};
