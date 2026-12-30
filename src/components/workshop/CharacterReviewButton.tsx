"use client";

// 角色卡「AI 评审」入口 + 弹窗（Phase 8 · P8-1b 续）。
// 弹窗骨架在 `ReviewVerdictDialogButton`（§12.12 共享内核）；本壳只装配角色卡场景：
// 评审对象是这张卡（`review(character.id)`）、不带维度评分与改写（不合格的修法是
// 照建议改字段、再用既有「定妆照」通道重出）。projectId 取自当前活跃项目（getActiveId）。
import { useState } from "react";

import { getActiveId } from "~/lib/project-canvas/canvas-store";
import { useScopedProjectId } from "~/components/studio/project-workspace/ProjectScope";
import { getRecordHumanVerdict, type CharacterVerdictMode } from "~/lib/production/review-types";
import { setHumanCharacterVerdict } from "~/lib/production/run-client";
import type { Character } from "~/lib/workshop/types";

import { HumanVerdictRow } from "./HumanVerdictRow";
import { ReviewVerdictDialogButton } from "./ReviewVerdictDialogButton";
import { useCharacterReview } from "./hooks/use-character-review";

export type CharacterReviewButtonProps = {
  character: Character;
};

const VERDICT_MODE_OPTIONS = [
  { label: "重提取", value: "reextract" },
  { label: "定向改写", value: "rewrite" },
];

export const CharacterReviewButton = ({ character }: CharacterReviewButtonProps) => {
  const scopedProjectId = useScopedProjectId();
  const [fallbackProjectId] = useState<string>(() => getActiveId() ?? "");
  const projectId = scopedProjectId ?? fallbackProjectId;
  const [humanVerdict, setHumanVerdict] = useState(() => getRecordHumanVerdict(character));
  const review = useCharacterReview(projectId);

  const submitVerdict = async (pass: boolean, note: string, mode?: string) => {
    if (!projectId) {
      return;
    }
    const targetMode: CharacterVerdictMode = mode === "reextract" ? "reextract" : "rewrite";
    const next = await setHumanCharacterVerdict(projectId, character.id, pass, note, targetMode);
    setHumanVerdict(next);
  };

  return (
    <ReviewVerdictDialogButton
      busyText="正在评审…"
      controller={{
        verdict: review.verdict,
        busy: review.reviewing,
        error: review.error,
        review: () => review.review(character.id),
      }}
      description="由 AI 对这张角色卡的文本设定做质检；人工否决可选重提取或定向改写，通过则跳过该角色的返工。"
      footerExtra={
        <HumanVerdictRow
          modeOptions={VERDICT_MODE_OPTIONS}
          onSubmit={submitVerdict}
          verdict={humanVerdict}
        />
      }
      label="AI 评审这张角色卡"
      title={`角色卡评审 · ${character.name || "未命名角色"}`}
    />
  );
};
