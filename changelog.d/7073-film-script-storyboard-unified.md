## Fixed

- **「从剧本直接建片」接回工坊同一条分镜链**：`createFilm` 不再走独立的 `film-script.ts` 解析，而是先用统一分镜提示词 / schema（`storyboard-prompt.ts`）逐镜规划，再建工坊项目记录并复用 `createFilmFromProject` 落片；模型返回的 `dialogue`、`characterNames`、`description`、`cameraMove` 逐镜保留，镜头落库后 `params.dialogue` 非空且角色可匹配。
- **移除写死台词模板与机械机位轮转**：`script-parser.ts` 的短想法扩写不再拼「（旁白）故事，从这一刻开始。」等模板句；离线回落每场只产一镜且不把台词塞进画面描述，模型失败时在影片日志写入 warn 读数。
- **用例**：`src/server/film/film-script-storyboard.test.ts` 覆盖逐镜台词/角色/描述差异、模型失败回落日志、离线无模板台词，以及建片后 `params.dialogue` 与视觉圣经 / 负面清单保留。
