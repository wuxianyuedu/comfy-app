"use client";

/** 特效结果卡：复用 research 状态/动作，只把媒体区替换成精灵图网格预览。 */
import {
  ResearchResultCard,
  type ResearchResultMeta,
} from "~/components/studio/assets/ResearchResultCard";
import type { ResearchResult } from "~/components/studio/research/hooks/use-research-library";

import { EFFECT_SEQUENCE_DEFAULTS } from "./effect-sequence";
import type { EffectPreset } from "./effect-preset-model";
import { SpriteSheetPreview } from "./SpriteSheetPreview";

export const EffectResultCard = ({
  id,
  onAddToLibrary,
  onCancel,
  onRetry,
  preset,
  result,
}: {
  id: string;
  onAddToLibrary: (result: ResearchResultMeta) => void;
  onCancel: (id: string) => void;
  onRetry?: (() => void) | undefined;
  preset: EffectPreset;
  result?: ResearchResult | undefined;
}) => {
  return (
    <ResearchResultCard
      id={id}
      imageLabel={`${preset.name} 精灵图`}
      name={preset.name}
      onAddToLibrary={onAddToLibrary}
      onCancel={onCancel}
      {...(onRetry === undefined ? {} : { onRetry })}
      renderMedia={(media) => (
        <SpriteSheetPreview
          key={`${preset.id}-${result?.taskId ?? media.url ?? ""}`}
          name={preset.name}
          params={result?.generationParams ?? EFFECT_SEQUENCE_DEFAULTS}
          src={media.url ?? ""}
        />
      )}
      {...(result === undefined ? {} : { result })}
    />
  );
};
