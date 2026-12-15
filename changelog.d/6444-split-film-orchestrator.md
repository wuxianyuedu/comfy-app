## Changed

- **拆文件第二刀：`src/server/film/orchestrator.ts` 885 行 → 四份 + 入口**。按职责切，
  入口只留生命周期；调用方导入路径一字不变（公开面原样转出）。
  - `film-types.ts`：`FilmShotInput` / `CreateFilmInput` 两张输入契约（叶子模块，零运行期 import）。
  - `film-script.ts`：「剧本 → 镜头提示词列表」——LLM 结构化解析 + 离线兜底 + 机位关键词拼装。
  - `film-create.ts`：两条建片入口（剧本自解析 / 统一项目镜头）+ 唯一落库点
    `persistFilmWithShots` + 选型留痕 `selectionFor` + `CreateFilmFromProjectInput`。
  - `film-shot.ts`：单镜生成 `generateVideoShot`（首帧决策链与两条生成通道）。
  - `orchestrator.ts`：`startFilm` / `cancelFilm` + 转出 `createFilm` / `createFilmFromProject` /
    三张类型 / `resumeStalledFilms`。

## Fixed

- **`no-shadow`** 在 `parseScriptToShots` 里的那 1 处：`expanded.map((expanded) => …)` 的回调参数
  遮蔽了外层 `expanded`，改叫 `scene`。
- **`typescript/no-unnecessary-condition`** 在 `createFilmFromProject` 的 `shot.characterIds ?? []`：
  类型说必有、数据却是外部 JSON，保留守卫 + 行内禁用 + 写明理由；该行原本挂在
  `orchestrator.ts` 名下，随文件搬家后挂账行摘掉。
