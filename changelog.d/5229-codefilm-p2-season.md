## Added

- 代码驱动影片 P2′（#5229）：新增季合同（共享 layout + 多集合同）schema 与拆分纯函数，静态 QA 校验
  集号连续 / 引用季级地图 / 跨集帧时钟接续；集首镜挂 `continuityFromShotId` 接上一集末镜。
  `contractToShots` 补 `prompt` / `negativePrompt`（与逐镜入队同源），供 `seriesGeneration.batchGenerateSeason`
  消费而非空提示词白烧算力。新增 `codeFilm.seasonPreview` / `renderSeason` 两口：逐集落 production.shots，
  交回 seasonId 复用现成幂等整季入口（不建第二套入队）。11 条新用例。
