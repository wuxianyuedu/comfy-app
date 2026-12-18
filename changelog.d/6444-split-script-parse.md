## Changed

- **拆文件第四十九刀：`workshop/script-parse.ts` 662 → 三份**（纯函数模块，按职责切）。
  - `script-parse-characters.ts`（162 行）：**角色侧** —— 类型契约（`ParsedCharacterDraft` /
    `ShotEntry` / `VALID_SHOT_TYPES`）、`asStr` / `parseCharacterEntries` /
    `parseCharacterEntry` / `matchCharacterNames`。
  - `script-parse-shots.ts`（263 行）：**场景 / 分镜侧** —— `SceneHeadingInfo` /
    `matchSceneHeading` / `normalizeMarker` / `extractLocationTime` / `normalizeLocation` /
    `parseShotDrafts` / `draftToShotEntry` / LLM 提取通道的 prompt 与解析。
  - `script-parse.ts`（244 行）：入口 —— `parseExtractedCharacters` / `parseExtractedShots` /
    `parseImportedCharacterCards` / `mergeCharacterDrafts` / `matchSceneByHeading`，并按原路径
    转出前两份的公开符号。

  依赖方向单一：shots 读 characters 的 `asStr` 与类型契约，characters 不回头；主文件读两份。

## Fixed

- **三条挂账归零**：`max-lines` 1 份、`typescript/no-unnecessary-condition` 2 处
  （命名组捕获的 `?.` —— 外部正则边界，缺组时为 undefined，按既有口径留守卫 + 行内理由）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
