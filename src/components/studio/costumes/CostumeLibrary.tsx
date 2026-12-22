"use client";

/**
 * 服饰库页（ISSUE #5125）：108 条动漫服饰预设的可搜索提示词库。
 * 取数 / 生图 / 入库全部走 research 域共用实现，本页只给文案与分类。
 */
import { useResearchLibrary } from "~/components/studio/research/hooks/use-research-library";
import {
  ResearchLibraryView,
  type ResearchLibraryViewConfig,
} from "~/components/studio/research/ResearchLibraryView";
import type { CostumePreset } from "./costume-presets";
import {
  buildCostumeNegative,
  buildCostumePrompt,
  costumeCategoryOf,
  COSTUME_CATEGORIES,
  COSTUME_PRESETS,
} from "./costume-presets";

/* 与同族库（服饰 / 装饰 / 脸 / 特效）的重合只有这份 config 的**形状**：共享的生成 / 取消 /
 * 入库已经全在 `useResearchLibrary` + `ResearchLibraryView`，这里剩下的是一张本库的数据表
 * （预设、分类、文案）—— 各库的表内容不同，合并成一个工厂只会把五张表塞进一个文件。
 * 定性：同构族的**配置**，不是两份实现（规范 §12.12 的修法已由共用引擎落地）。 */
const config: ResearchLibraryViewConfig<CostumePreset> = {
  buildPrompt: buildCostumePrompt,
  category: "character",
  emptyHint: "先勾选至少一件服饰",
  libraryKey: "costumes",
  footnote: "服饰库用于找版型与材质；勾选多件即可一次入队对比，成品可加入资产库。",
  groupOf: costumeCategoryOf,
  groups: [
    { key: "all", label: "全部" },
    ...COSTUME_CATEGORIES.map((category) => ({ key: category, label: category })),
  ],
  itemLabel: "服饰",
  negative: buildCostumeNegative,
  presets: COSTUME_PRESETS,
  /* `TAG_TO_CATEGORY` 归一后显示粗类名（如日式/韩式→日韩），选「日韩」的行不再只标细类。 */
  presetDetails: (preset) => `粗类 ${costumeCategoryOf(preset)}`,
  searchPlaceholder: "搜索中式 / 日韩（日式 + 韩式） / 职业 / 奇幻服饰",
  view: "costumes",
};

export const CostumeLibrary = () => {
  const controller = useResearchLibrary(config);
  return <ResearchLibraryView config={config} controller={controller} />;
};
