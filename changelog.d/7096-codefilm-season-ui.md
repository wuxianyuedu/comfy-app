## Added

- 代码成片工作台新增「季」页签（FR-CF-08）：选一季并粘贴季合同 JSON，拆集预览表展示集号 / 标题 / 帧区间 / 引用校验结果 / 逐集进度，支持每集入队与整季一键入队；视图不新增 IO，预览与落库经 `codefilm-client`，逻辑在 `use-codefilm-season`。
- `seasonPreview` 逐集返回集号、帧区间与校验问题；`batchGenerateSeason` 支持可选 `episodeNumber`，单集入队复用同一批量入口与幂等守卫。
