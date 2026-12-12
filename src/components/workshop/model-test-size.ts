// ── 测试模型 · 表单值 ⇄ 工坊尺寸表达的换算（从 model-test-config 抽出，#6458）──
// 尺寸族（比例 / 百万像素 / 分辨率 / 倍数）在测试页表单值与 SizeSpec 之间来回换算；
// 换算本体复用 size-presets 的纯函数，这里只做键位搬运。
import {
  megapixelLabel,
  normalizeSizeSpec,
  sizeSpecToRelay,
  type SizeScene,
  type SizeSpec,
} from "~/lib/media/size-presets";

import { numericValue, type ModelTestValues } from "./model-test-config";

/* ── 尺寸表单值 ⇄ 工坊尺寸表达（两套形状的桥，ISSUE #3778）──────────────
 *  测试页的表单值按统一输入类型收值（aspect-ratio / megapixels / resolution /
 *  multiple 四键）；尺寸下拉（ShotSizePicker）吃的是 `SizeSpec`（比例 + 清晰度
 *  档 + 倍数）。换算全部走 `size-presets` 的既有纯函数（normalizeSizeSpec /
 *  sizeSpecToRelay），这里只做键位搬运 —— 两处各拼一套换算就会漂移。 */

/** 表单值 → 尺寸表达。分辨率档优先（`resolution` 带档位名）；否则按百万像素
 *  读（"2.5" → "2.5M"）；全空回落默认档（normalizeSizeSpec 的兜底）。 */
export function sizeValuesToSpec(values: ModelTestValues): SizeSpec {
  const resolution = values.resolution?.trim() ?? "";
  const mp = values.megapixels?.trim() ?? "";
  return normalizeSizeSpec({
    /* 正向条件（no-negated-condition）：分辨率档优先，其次百万像素，全空交给
     * normalizeSizeSpec 的默认兜底。 */
    clarity: resolution === "" ? (mp === "" ? undefined : megapixelLabel(Number(mp))) : resolution,
    multiple: numericValue(values.multiple),
    /* 空串原样交给 normalizeRatioLabel（它把空 / 脏值回落默认），不用 || 折 undefined。 */
    ratio: values["aspect-ratio"]?.trim(),
  });
}

/** 尺寸表达 → 表单值：比例短标签、百万像素（分辨率档 = 该档实际总像素）、
 *  对齐倍数、分辨率档位名（百万像素档清空 —— 同一口只带一种表达）。 */
export function sizeSpecToValues(spec: SizeSpec, scene: SizeScene): ModelTestValues {
  const relay = sizeSpecToRelay(spec, scene);
  return {
    "aspect-ratio": relay.aspectRatio,
    megapixels: relay.megapixels,
    multiple: String(relay.multiple),
    resolution: relay.resolution ?? "",
  };
}
