"use client";

/**
 * 特效库页：2D 特效预设的浏览、组合、批量生图与入库闭环。
 *
 * 取数 / 生成 / 取消 / 入库全部复用 research 域（规范 17 §17.2 / 硬规则 20），
 * 本文件只给文案、分类与提示词拼法。首期聚焦 2D 特效关键帧与贴图，后续序列 /
 * 合成可在同一套 controller 上扩展。
 */
import {
  ResearchLibraryView,
  type ResearchLibraryViewConfig,
} from "~/components/studio/research/ResearchLibraryView";
import { useResearchLibrary } from "~/components/studio/research/hooks/use-research-library";

import { EffectResultCard } from "./EffectResultCard";
import { EffectSequenceControls } from "./EffectSequenceControls";
import { buildEffectSequenceSuffix, effectSequenceSprite } from "./effect-sequence";
import {
  buildEffectNegative,
  buildEffectPrompt,
  EFFECT_GROUPS,
  EFFECT_PRESETS,
  effectMetadataLabel,
  type EffectPreset,
} from "./effect-presets";

const config: ResearchLibraryViewConfig<EffectPreset> = {
  allowPromptNote: true,
  buildPrompt: buildEffectPrompt,
  category: "effect",
  emptyHint: "先勾选至少一个特效",
  libraryKey: "effects",
  footnote:
    "2D 特效生产闭环：选特效 → 补镜头与材质 → 设定序列帧 → 批量生成精灵图 → 网格预览 / 下载 → 加入资产库「特效」。",
  generationSuffix: buildEffectSequenceSuffix,
  groupOf: (preset) => preset.category,
  groups: EFFECT_GROUPS,
  itemLabel: "特效",
  negative: buildEffectNegative,
  presetDetails: effectMetadataLabel,
  presets: EFFECT_PRESETS,
  processSteps: [
    { description: "按元素 / 战斗 / 天气 / 游戏反馈等门类挑选", title: "选特效" },
    { description: "补镜头、材质、节奏与配色，形成可复制提示词", title: "定方向" },
    { description: "设帧数 / 列数 / FPS / 循环，选模型批量生成精灵图", title: "生成序列帧" },
    { description: "网格预览、单条取消、按需要重新生成", title: "对比挑图" },
    { description: "下载精灵图或加入资产库「特效」分类", title: "沉淀资产" },
  ],
  renderGenerationControls: (controller) => (
    <EffectSequenceControls
      onChange={(next) => {
        for (const [key, value] of Object.entries(next)) {
          controller.setGenerationParam?.(key, value);
        }
      }}
      params={controller.generationParams ?? {}}
    />
  ),
  renderResult: ({ onAddToLibrary, onCancel, onRetry, preset, result }) => (
    <EffectResultCard
      id={preset.id}
      onAddToLibrary={onAddToLibrary}
      onCancel={onCancel}
      onRetry={onRetry}
      preset={preset}
      result={result}
    />
  ),
  searchPlaceholder: "搜索火焰 / 冲击波 / 像素 / 转场…",
  /* 序列帧参数随任务落库（ISSUE #6613）：特效产物是一张精灵图，光是「一张 PNG」
   * 到了历史 / 资产库里就只剩缩略图 —— 把四个数存进去，下游才播得起来。 */
  taskParams: (params) => ({ sprite: effectSequenceSprite(params) }),
  view: "effects",
};

export const EffectsLibrary = () => {
  const controller = useResearchLibrary<EffectPreset>(config);
  return <ResearchLibraryView<EffectPreset> config={config} controller={controller} />;
};
