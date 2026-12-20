"use client";

/**
 * 装饰库页（ISSUE #5126）：108 条角色配饰预设的可搜索提示词库。
 * 与服饰库共用 research 域的视图 / hook / 入库链路，不新造第二套。
 */
import { useResearchLibrary } from "~/components/studio/research/hooks/use-research-library";
import {
  ResearchLibraryView,
  type ResearchLibraryViewConfig,
} from "~/components/studio/research/ResearchLibraryView";
import {
  ACCESSORY_CATEGORIES,
  accessoryCategoryOf,
  buildAccessoryNegative,
  buildAccessoryPrompt,
  ACCESSORY_PRESETS,
} from "./accessory-presets";
import type { AccessoryPreset } from "./accessory-presets";

const config: ResearchLibraryViewConfig<AccessoryPreset> = {
  buildPrompt: buildAccessoryPrompt,
  category: "character",
  emptyHint: "先勾选至少一件装饰",
  libraryKey: "accessories",
  footnote: "装饰库用于找佩戴位置与材质；勾选多件即可一次入队对比，成品可加入资产库。",
  /* 108 条全平铺很难扫：分类已在预设 tags[0] 上，直接接共用视图的分类 chip
   * 与「全选本类」（#5935），不另造筛选组件。 */
  groupOf: accessoryCategoryOf,
  groups: [
    { key: "all", label: "全部" },
    ...ACCESSORY_CATEGORIES.map((category) => ({ key: category, label: category })),
  ],
  itemLabel: "装饰",
  negative: buildAccessoryNegative,
  presets: ACCESSORY_PRESETS,
  searchPlaceholder: `搜索${ACCESSORY_CATEGORIES.join(" / ")}`,
  view: "accessories",
};

export const AccessoryLibrary = () => {
  const controller = useResearchLibrary(config);
  return <ResearchLibraryView config={config} controller={controller} />;
};
