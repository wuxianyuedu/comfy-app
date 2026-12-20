/**
 * 素材库（脸 / 风格 / 服饰 / 装饰 / 特效）共用引擎的**类型**叶子模块：一格生成结果
 * 与库配置。逻辑在 `hooks/use-research-library` 与 `research-generate-core`，两边都
 * 要吃这份类型 —— 放叶子保持依赖单向（§12.7），主 hook 原样 re-export 让旧调用点
 * 不必改 import。
 */
import type { GenerateInput } from "~/lib/workshop/generation-client";
import type { ResearchPreset } from "~/components/studio/research/research-preset-types";

/** 一格生成结果；本地通道带 taskId，远端通道带入库所需的提示词 / 模型名。 */
export type ResearchResult = {
  error?: string;
  /** 生成本次结果时使用的结构化参数快照（序列帧等扩展用）。 */
  generationParams?: Record<string, string>;
  modelName?: string;
  negativePrompt?: string;
  prompt?: string;
  status: "pending" | "cancelling" | "cancelled" | "done" | "failed";
  taskId?: string;
  url?: string;
};

export type ResearchLibraryConfig<P extends ResearchPreset> = {
  /** 一条预设 → 可直接送 T2I 的正向词。 */
  buildPrompt: (preset: P) => string;
  /** 勾选为空时的提示文案。 */
  emptyHint: string;
  /** 结构化生成参数 → 附加到每条提示词的约束（序列帧等扩展用）。 */
  generationSuffix?: (params: Readonly<Record<string, string>>) => string;
  /** 库标识：尺寸记忆与「最近结果缩略图」都按它分库存取（本机持久化）；
   *  缺省 = 两项记忆增强都不启用（生成链路不受影响）。 */
  libraryKey?: string;
  /** 负向词（全库统一口径，由各页出口传入）。 */
  negative: () => string;
  /** 本页全部预设（顺序即界面顺序）。 */
  presets: ReadonlyArray<P>;
  /** 结构化生成参数 → 要并进生成入参的字段。缺省不写；`null` = 本次无需落库。 */
  taskParams?: (params: Readonly<Record<string, string>>) => Partial<GenerateInput> | null;
};
