/**
 * 特效库注册表：12 个静态分类文件汇总（规范 17 §17.2 ①配置层）。
 *
 * 每类 12 条，共 144 条；分类文件自身保序，汇总顺序即界面顺序。
 * 结构化元数据与提示词拼法在 effect-preset-model.ts 单一收口。
 */
import { EFFECT_PRESETS_CG } from "./effect-presets/effect-presets-cg";
import { EFFECT_PRESETS_COMBAT } from "./effect-presets/effect-presets-combat";
import { EFFECT_PRESETS_ELEMENTAL } from "./effect-presets/effect-presets-elemental";
import { EFFECT_PRESETS_ENERGY } from "./effect-presets/effect-presets-energy";
import { EFFECT_PRESETS_GAME } from "./effect-presets/effect-presets-game";
import { EFFECT_PRESETS_MAGIC } from "./effect-presets/effect-presets-magic";
import { EFFECT_PRESETS_PARTICLES } from "./effect-presets/effect-presets-particles";
import { EFFECT_PRESETS_POSTFX } from "./effect-presets/effect-presets-postfx";
import { EFFECT_PRESETS_STYLIZED } from "./effect-presets/effect-presets-stylized";
import { EFFECT_PRESETS_TRANSITION } from "./effect-presets/effect-presets-transition";
import { EFFECT_PRESETS_UI } from "./effect-presets/effect-presets-ui";
import { EFFECT_PRESETS_WEATHER } from "./effect-presets/effect-presets-weather";
import type { EffectPreset } from "./effect-preset-model";

export const EFFECT_PRESETS: ReadonlyArray<EffectPreset> = [
  ...EFFECT_PRESETS_ELEMENTAL,
  ...EFFECT_PRESETS_ENERGY,
  ...EFFECT_PRESETS_COMBAT,
  ...EFFECT_PRESETS_WEATHER,
  ...EFFECT_PRESETS_PARTICLES,
  ...EFFECT_PRESETS_TRANSITION,
  ...EFFECT_PRESETS_STYLIZED,
  ...EFFECT_PRESETS_POSTFX,
  ...EFFECT_PRESETS_MAGIC,
  ...EFFECT_PRESETS_GAME,
  ...EFFECT_PRESETS_CG,
  ...EFFECT_PRESETS_UI,
];

export {
  buildEffectNegative,
  buildEffectPrompt,
  EFFECT_CATEGORIES,
  EFFECT_GROUPS,
  EFFECT_NEGATIVE_PROMPT,
  EFFECT_PREFIX,
  EFFECT_SUFFIX,
  effectMetadataLabel,
  type EffectPreset,
} from "./effect-preset-model";
