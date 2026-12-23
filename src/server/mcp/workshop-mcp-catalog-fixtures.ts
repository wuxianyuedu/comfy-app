/** 系列 / 资产目录工具的测试入参（独立成文件，避免主 MCP 测试文件撞行数棘轮）。 */
export const CATALOG_TOOL_CALLS: Record<string, Record<string, unknown>> = {
  workshop_list_series: {},
  workshop_create_series: { title: "测试系列" },
  workshop_list_episodes: {},
  workshop_create_episode: { seriesId: "sr1" },
  workshop_list_series_assets: { seriesId: "sr1" },
  workshop_create_series_asset: { seriesId: "sr1", kind: "style", name: "风格" },
  workshop_link_series_asset: { assetId: "a1", episodeId: "e1" },
  workshop_unlink_series_asset: { assetId: "a1", episodeId: "e1" },
  workshop_promote_character_to_series: { sessionId: "sess_1", characterId: "c1" },
  workshop_list_assets: {},
  workshop_add_to_asset_library: { sessionId: "sess_1", shotId: "s1" },
};

/** 需要应用内媒体执行器的工具：无 media 时必须是 isError。 */
export const MEDIA_REQUIRED_TOOLS = new Set([
  "workshop_review_script",
  "workshop_revise_script",
  "workshop_review_shot",
  "workshop_review_shot_image",
  "workshop_review_character",
  "workshop_autoselect_shot",
  "workshop_regenerate_shot",
  "workshop_set_shot_audio",
  "workshop_upload_audio",
  "workshop_list_series",
  "workshop_create_series",
  "workshop_list_episodes",
  "workshop_create_episode",
  "workshop_list_series_assets",
  "workshop_create_series_asset",
  "workshop_link_series_asset",
  "workshop_unlink_series_asset",
  "workshop_promote_character_to_series",
  "workshop_list_assets",
  "workshop_add_to_asset_library",
]);
