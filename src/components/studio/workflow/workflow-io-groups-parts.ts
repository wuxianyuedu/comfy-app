import { isRecord } from "~/lib/is-record";

/** 守卫式收窄：RAW 图节点 → 控件槽位读取的最小视图。
 *  inputs 只保留具名控件（name 非空字符串），不收连线输入的杂项形状。 */
export function asNodeSlotView(value: unknown): {
  inputs: Array<{ name: string; widget?: unknown }>;
  widgets: Array<unknown>;
} | null {
  if (!isRecord(value)) {
    return null;
  }
  const rawInputs = value["inputs"];
  const rawWidgets = value["widgets_values"];
  if (!Array.isArray(rawInputs) || !Array.isArray(rawWidgets)) {
    return null;
  }
  const inputs: Array<{ name: string; widget?: unknown }> = [];
  for (const item of rawInputs) {
    if (!isRecord(item)) {
      continue;
    }
    const name = item["name"];
    if (typeof name !== "string" || name === "") {
      continue;
    }
    inputs.push({ name, widget: item["widget"] });
  }
  return { inputs, widgets: rawWidgets };
}

/* ── ResolutionSelector 的快捷预设 ──
 *  有些自定义节点（如 ResolutionSelector）不暴露原始 width/height，而是 `aspect_ratio`（COMBO，
 *  值形如 "16:9 (Widescreen)" 的标签字符串）加 `megapixels`（FLOAT，1 ≈ 100 万总像素）；从这两个值推不出 W/H。
 *  `parseRatioFromLabel` 让选择器仍能从工作流特有的标签字符串里认出**真实**比例 —— 写法不同（"16:9 宽屏"）也能高亮对，而不是静默落到「自定义」。 */
export const ASPECT_RATIO_LABEL_PRESETS: [
  { label: string; ratio: number; value: string },
  ...Array<{ label: string; ratio: number; value: string }>,
] = [
  { label: "1:1", value: "1:1 (Square)", ratio: 1 },
  { label: "4:3", value: "4:3 (Standard)", ratio: 4 / 3 },
  { label: "3:2", value: "3:2 (Photo)", ratio: 3 / 2 },
  { label: "16:9", value: "16:9 (Widescreen)", ratio: 16 / 9 },
  { label: "21:9", value: "21:9 (Ultrawide)", ratio: 21 / 9 },
  { label: "9:16", value: "9:16 (Portrait)", ratio: 9 / 16 },
  { label: "2:3", value: "2:3 (Portrait Photo)", ratio: 2 / 3 },
];
