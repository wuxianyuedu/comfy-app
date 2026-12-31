"use client";

import type { RouterOutputs } from "~/trpc/react";
import type { SeriesQueryStates } from "./use-series-organizer-queries";

export type Series = RouterOutputs["series"]["list"][number];

export type Season = RouterOutputs["series"]["seasons"][number];

export type Episode = RouterOutputs["series"]["episodes"][number];

export type CurrentEpisode = NonNullable<RouterOutputs["series"]["byProject"]>;

export type CharacterEntity = RouterOutputs["series"]["characters"][number];

export type EpisodeCharacterLink = RouterOutputs["series"]["episodeCharacters"][number];

/** 反向：某角色被哪些集引用（FR-SR-03 ②）。 */
export type CharacterEpisodeRef = RouterOutputs["series"]["characterEpisodes"][number];

/** 整季生成进度（FR-SR-04 ③）：按集 总/完成/失败/进行中/待生成。 */
export type SeasonProgressRow =
  RouterOutputs["seriesGeneration"]["seasonGenerationProgress"][number];

/** 角色可改字段（UI 编辑面）。params / portraits 由生产侧/导入携带，UI 不直编。 */
export type CharacterPatch = Partial<{
  ageGender: string;
  appearance: string;
  costume: string;
  name: string;
  negativePrompt: string;
  personality: string;
  portraitUrl: string | undefined;
  positivePrompt: string;
  skillSlug: string | undefined;
  styleTags: Array<string>;
  temperament: string;
}>;

export type SeriesOrganizerController = {
  assignCurrentProject: (episodeId: string) => void;
  /** 整季一次提交生成（FR-SR-04 ①②）。 */
  batchGenerateSeason: (workflowId: string) => void;
  /** 整季生成是否进行中。 */
  batchGenerating: boolean;
  /** 反向：当前正在查看的角色被哪些集引用（FR-SR-03 ②）。 */
  characterEpisodes?: Array<CharacterEpisodeRef> | undefined;
  /** 当前选中系列下的角色库列表。 */
  characters?: Array<CharacterEntity> | undefined;
  clearInspectedCharacter: () => void;
  /** 角色库：建 / 改 / 删。 */
  createCharacter: (seriesId: string, name: string) => Promise<void>;
  /** 新建角色在途（按钮禁用判据）。 */
  createCharacterPending: boolean;
  createEpisode: (seasonId: string, title: string) => Promise<void>;
  /** 新建集在途（按钮禁用判据，相关记录：双击不再重复建行）。 */
  createEpisodePending: boolean;
  createSeason: (seriesId: string, title: string) => Promise<void>;
  /** 新建季在途（按钮禁用判据，相关记录）。 */
  createSeasonPending: boolean;
  createSeries: (title: string) => Promise<void>;
  /** 新建系列在途（按钮禁用判据）。 */
  createSeriesPending: boolean;
  /** 当前项目归属的集（无归属为 null）。 */
  currentEp?: CurrentEpisode | null | undefined;
  deleteCharacter: (id: string) => Promise<void>;
  deleteEpisode: (id: string) => Promise<void>;
  deleteSeason: (id: string) => Promise<void>;
  deleteSeries: (id: string) => Promise<void>;
  /** 当前选中集已关联的角色（含定位 role）。 */
  episodeCharacters?: Array<EpisodeCharacterLink> | undefined;
  episodeId: string | null;
  /** 当前选中季下的集列表。 */
  episodes?: Array<Episode> | undefined;
  /** FR-SR-05 ①：导出本季剧集交付清单（逐集成片路径 / 时长 / 分辨率 / 文件大小 / 字幕），下载 JSON。 */
  exportDeliveryManifest: (seasonId: string) => Promise<void>;
  injectToProduction: (projectId: string) => Promise<void>;
  /** 反向查询：查看某角色被哪些集引用（FR-SR-03 ②）。 */
  inspectCharacterEpisodes: (characterId: string) => void;
  /** 正在查看引用集的角色 id（null = 没在查看）。 */
  inspectedCharacterId: string | null;
  /** 集 ↔ 角色关联。 */
  linkCharacter: (episodeId: string, characterId: string) => void;
  /** 双向同步：把项目角色提升进系列库 / 把系列库角色注入项目。 */
  promoteFromProduction: (projectId: string) => Promise<void>;
  /** 各查询的错误 / 加载 / 重试状态。 */
  queryStates: SeriesQueryStates;
  renameEpisode: (id: string, title: string) => Promise<void>;
  renameSeason: (id: string, title: string) => Promise<void>;
  renameSeries: (id: string, title: string) => Promise<void>;
  seasonId: string | null;
  /** 整季生成进度（FR-SR-04 ③）：按集 总/完成/失败/进行中/待生成。 */
  seasonProgress?: Array<SeasonProgressRow> | undefined;
  /** 当前选中系列下的季列表。 */
  seasons?: Array<Season> | undefined;
  selectEpisode: (id: string | null) => void;
  selectSeason: (id: string | null) => void;
  selectSeries: (id: string | null) => void;
  seriesId: string | null;
  /** 系列列表。 */
  seriesList?: Array<Series> | undefined;
  unlinkCharacter: (episodeId: string, characterId: string) => void;
  updateCharacter: (id: string, patch: CharacterPatch) => Promise<void>;
  /** FR-SR-05：编辑集级元数据（简介 / 封面 / 目标时长，title 已有 renameEpisode）。 */
  updateEpisodeMeta: (
    id: string,
    patch: { coverUrl?: string | null; synopsis?: string; targetDurationSec?: number | null },
  ) => Promise<void>;
  /** 工作流模板列表（供「整季生成」选择用）。 */
  workflows?: Array<{ id: string; name: string }> | undefined;
};
