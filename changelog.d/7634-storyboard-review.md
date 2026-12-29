## Fixed

- 自主 run 的 `reprompt` 改写现在同时消费视觉评审 `imageReview` 与文本评审 `review`：`imageReview.issues`（手崩 / 角色走形 / 透视错误等硬伤）排在最前，文本缺陷补后，两边建议合并去重，不再只吃文本意见。
- 零成本文本评审前移到分镜规划之后、生图之前：新增 `review_storyboard` 动作（规划器、执行器、日志标签、审批阶段与付费动作口径同步接入）；评审通过记 `storyboardPassedRev`，出图后的 `review_shots` 对已通过 rev 跳过重复文本评审、只做视觉评审；未通过先 `reprompt` 改写提示词并记录 `storyboardReviewedRev` 新 rev 再出图，评审本身失败仍记未评审并停在 `storyboard` 人工停点。
- 同步补齐规划器 / 引擎 / 改写提示词单测，更新 `FR-QA-07`、`FR-AG-02` 与阶段文档。
