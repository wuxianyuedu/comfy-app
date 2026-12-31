/** 合同镜头 → 工坊 `Shot[]` 的纯映射。
 *
 * 合同是「代码」，Shot 是工坊与 production.shots 既有的真值形状。这一层只做形状
 * 翻译，不写库、不调 LLM、不碰 task 表 —— 落库由调用方（P1 的 orchestrator）负责。
 *
 * 输出保持 `shotSchema` 的形状：调用方逐条过 `shotSchema.parse`（读侧 / 持久化
 * schema，保留 prompt / negativePrompt；写侧 `shotInputSchema` 会把提示词强制清空，
 * 不能用来接这一层，ISSUE #5536）。 */
import type { CodeFilmContract } from "./contract-schema";
import { expandKeyframes } from "./keyframe-expander";
import { buildShotPrompt, CODEFILM_NEGATIVE_PROMPT } from "./contract-to-runs";

/** 合同 → Shot 数组。id 用合同已有的镜号 id（硬规则：不生成第二套身份）。
 *
 *  prompt / negativePrompt 是 P2′ 补的关键字段：`batchGenerateSeason` 从落库的
 *  `shot.prompt` 取提示词，缺了它整季批量会用空提示词白烧算力。提示词与逐镜
 *  入队共用 `buildShotPrompt`，两处不会漂移。 */
export function contractToShots(
  contract: CodeFilmContract,
  /** 集首镜的跨集接力来源（上一集末镜 id）；只在首镜上挂，其余镜留空。 */
  continuityFromShotId?: string,
): Array<{
  cameraAngle?: string;
  characterIds: Array<string>;
  continuityFromShotId?: string;
  description: string;
  duration: number;
  id: string;
  index: number;
  motion: "low" | "medium" | "high";
  negativePrompt: string;
  params: Record<string, unknown>;
  prompt: string;
  sceneHeading: string;
  sceneId: string;
  shotType: string;
  status: "idle";
  transition: "cut" | "dissolve" | "fade";
}> {
  const frames = expandKeyframes(contract);
  const byIndex = [...contract.shots].sort((a, b) => a.index - b.index);
  const firstId = byIndex[0]?.id;
  return contract.shots.map((shot) => ({
    id: shot.id,
    index: shot.index,
    sceneId: shot.sceneId,
    sceneHeading: shot.sceneHeading,
    shotType: shot.shotType,
    ...(shot.cameraAngle === undefined ? {} : { cameraAngle: shot.cameraAngle }),
    description: shot.description,
    characterIds: shot.characterIds,
    status: "idle",
    duration: shot.duration,
    motion: shot.motion,
    transition: shot.transition,
    prompt: buildShotPrompt(contract, shot),
    negativePrompt: CODEFILM_NEGATIVE_PROMPT,
    ...(continuityFromShotId !== undefined && shot.id === firstId ? { continuityFromShotId } : {}),
    params: {
      source: "codefilm",
      contractId: contract.meta.title,
      camera: shot.camera,
      actionBeats: shot.actionBeats,
      keyframes: frames.filter((frame) => frame.shotId === shot.id),
      timeline: contract.timeline.shots.find((slice) => slice.shotId === shot.id) ?? null,
    },
  }));
}
