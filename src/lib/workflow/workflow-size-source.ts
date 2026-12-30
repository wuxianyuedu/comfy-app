// ── 尺寸来源绑定：工作流级 `paramMap.sizeSource.mode:<模式>` 的唯一词表 ──
//
// 有一类工作流不接收尺寸入参：画面尺寸由某一张输入图本身决定（图生图取第一张参考图，
// 首帧图生视频取首帧图）。此前数据模型只能表达「尺寸口落到哪一行端口」，表达不了
// 「这条工作流的尺寸根本不来自外部入参」，于是封装画布把尺寸卡显示成「未配置」、
// 测试界面照常给一个尺寸选择器、提交时报 `unmatched: size` —— 三处都与真实行为不符。
//
// 尺寸来源**只由工作流指定**（`paramMap.sizeSource.mode:<模式>`，与 `source` /
// `referenceLoaders` 同列不同键，权威形状见 `~/lib/workflow/workflow-param-map`）：
// 画布「对外参数」页签上，作者在某张图片卡上打开「作为视频尺寸 / 作为图片尺寸」开关
// 即写入该模式的来源（视频类与生图类都有，措辞随类别走）；模式契约不声明这一项
// （它不是模式的属性，不同工作流即使同模式也可能不同）。
// 不做「有参考图线且没尺寸线就自动推断」的启发式：那会把作者忘了连线误判成设计
// 意图，与映射层「不猜落点」的既有纪律冲突。
//
// 纯函数、无 React、无 IO；编辑画布与载荷/状态派生共用。

import { isPlainRecord } from "~/lib/is-record";
import { MODE_KEY_PREFIX } from "./workflow-param-mapping";

/** 尺寸来源的取值（唯一词表）：由哪一张输入图决定生成尺寸。
 *  值 = 契约里的图片口 id（`first-frame` / `last-frame` / `reference-image`）。
 *  顺序即偏好顺序：首选首帧图，其次尾帧图，最后首张参考图。 */
export const SIZE_SOURCE_VALUES = ["first-frame", "last-frame", "reference-image"] as const;

export type SizeSource = (typeof SIZE_SOURCE_VALUES)[number];

export function isSizeSource(value: unknown): value is SizeSource {
  return typeof value === "string" && (SIZE_SOURCE_VALUES as ReadonlyArray<string>).includes(value);
}

/** 各来源的用户口径文案（唯一出处：卡片列与测试页共用）。 */
const SIZE_SOURCE_TEXT: Record<SizeSource, { figure: string; switchLabel: string }> = {
  "first-frame": { figure: "首帧图", switchLabel: "使用首帧图尺寸" },
  "last-frame": { figure: "尾帧图", switchLabel: "使用尾帧图尺寸" },
  "reference-image": { figure: "第一张参考图", switchLabel: "使用第一张参考图尺寸" },
};

/** 来源对应的那张图的说法（首帧图 / 尾帧图 / 第一张参考图）。 */
export function sizeSourceFigure(source: SizeSource): string {
  return SIZE_SOURCE_TEXT[source].figure;
}

/** 尺寸卡下方只读说明的措辞（「使用首帧图尺寸」）。 */
export function sizeSourceSwitchLabel(source: SizeSource): string {
  return SIZE_SOURCE_TEXT[source].switchLabel;
}

/** 图片卡上「作为 X 尺寸」开关的措辞：视频类「作为视频尺寸」，生图类「作为图片尺寸」。 */
export function sizeSourceToggleLabel(video: boolean): string {
  return video ? "作为视频尺寸" : "作为图片尺寸";
}

/** 只读展示时「还没上传该图」的提示。 */
export function sizeSourcePendingHint(source: SizeSource): string {
  return `上传${sizeSourceFigure(source)}后自动显示生成尺寸`;
}

/** 只读展示时尺寸数值后面的来源后缀（「W × H（取自首帧图）」）。 */
export function sizeSourceDimsSuffix(source: SizeSource): string {
  return `取自${sizeSourceFigure(source)}`;
}

const NAMESPACE = "sizeSource";

/** 工作流级（`paramMap.sizeSource.mode:<模式>`）声明的尺寸来源；没有声明（`null`）= 按现有口径
 *  由外部尺寸值驱动 / 图内默认值兜底。 */
export function sizeSourceForMode(
  paramMap: unknown,
  mode: string | null | undefined,
): SizeSource | null {
  if (!isPlainRecord(paramMap) || mode === null || mode === undefined || mode === "") {
    return null;
  }
  const namespace = paramMap[NAMESPACE];
  if (!isPlainRecord(namespace)) {
    return null;
  }
  const entry = namespace[`${MODE_KEY_PREFIX}${mode}`];
  if (!isPlainRecord(entry)) {
    return null;
  }
  const from = entry["from"];
  return isSizeSource(from) ? from : null;
}

/** 把某个模式的尺寸来源写回 paramMap（不可变返回；`from: null` = 删除该模式的声明）。
 *
 * 只增改 `sizeSource` 命名空间，`source` / `output` / `referenceLoaders` 与其余键
 * 原样保留；模式表清空后连键一起摘掉，不留空壳。 */
export function withSizeSource(args: {
  /** null = 删除这一模式的尺寸来源声明。 */
  from: SizeSource | null;
  mode: string;
  paramMap: unknown;
}): Record<string, unknown> {
  const base = isPlainRecord(args.paramMap) ? { ...args.paramMap } : {};
  const rawNamespace = base[NAMESPACE];
  const namespace = isPlainRecord(rawNamespace) ? { ...rawNamespace } : {};
  const modeKey = `${MODE_KEY_PREFIX}${args.mode}`;
  if (isSizeSource(args.from)) {
    namespace[modeKey] = { from: args.from };
  } else {
    Reflect.deleteProperty(namespace, modeKey);
  }
  if (Object.keys(namespace).length > 0) {
    base[NAMESPACE] = namespace;
  } else {
    Reflect.deleteProperty(base, NAMESPACE);
  }
  return base;
}
