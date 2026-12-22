"use client";

/**
 * `FaceLibrary` — 角色脸库页（ISSUE #5087）。
 *
 * 取数 / 复制 / 生成 / 取消 / 入库与服饰库 / 装饰库 / 特效库共用一份引擎
 * （`research/hooks/use-research-library` + `research/ResearchLibraryView`），
 * 本文件只给脸库自己的文案、分类与提示词拼法（规范 17 §17.2 第④层）。
 * 此前这里另有一份 `hooks/use-face-library`，与共用引擎逐行重合 58% —— 同一套
 * 批量生成 / 取消 / 入库被写了两份，改一处漏一处；已按规范 §12.12 收口。
 */
import {
  ResearchLibraryView,
  type ResearchLibraryViewConfig,
} from "~/components/studio/research/ResearchLibraryView";
import { useResearchLibrary } from "~/components/studio/research/hooks/use-research-library";

import {
  buildFaceNegative,
  buildFacePrompt,
  FACE_GROUPS,
  FACE_PRESETS,
  faceGroupOf,
} from "./face-presets";
import type { FacePreset } from "./face-presets";

const config: ResearchLibraryViewConfig<FacePreset> = {
  buildPrompt: buildFacePrompt,
  category: "character",
  emptyHint: "先勾选至少一张脸",
  libraryKey: "face",
  footnote: "脸部词库与生图链路都与风格库共用；勾选多张脸即可一次入队批量生成。",
  /* 5 类分类 chip + `groupOf`：分类过滤与「全选本类」直接生效（共用 `ResearchLibraryView`）。 */
  groupOf: faceGroupOf,
  groups: [
    { key: "all", label: "全部" },
    ...FACE_GROUPS.map((group) => ({ key: group, label: group })),
  ],
  itemLabel: "脸部形象",
  negative: buildFaceNegative,
  presets: FACE_PRESETS,
  searchPlaceholder: "搜索脸型 / 瞳色 / 气质 / 题材",
  view: "face",
};

export const FaceLibrary = () => {
  const controller = useResearchLibrary<FacePreset>(config);
  return <ResearchLibraryView<FacePreset> config={config} controller={controller} />;
};
