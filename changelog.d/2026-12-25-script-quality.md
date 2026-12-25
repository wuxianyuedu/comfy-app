## Added

- 剧本质量确定性分析（`src/lib/workshop/script-quality.ts`）：按 n-gram 重合度判段落 / 台词近重复，按项目类型与集目标片长预算判篇幅 / 场次 / 单场过长，并用「场数 >= 1 且每场有动作描述」校验可拍性与拆场。
- 剧本评分量表升 `script-v2`（`src/lib/production/review-rubrics/script-v2.json`）：在结构 / 具象 / 基调一致 / 台词之外新增篇幅与节奏、重复度、可拍性三维，并作为硬性阈值维度。
- 分镜提示词携带项目类型与基调：`buildStoryboardSystemPrompt` / 上下文消息喂入类型与基调并要求按类型选择镜头语言；`buildShotPrompt` 以「风格基调」固定前缀写入逐镜提示词。

## Changed

- 剧本评审（`reviewScript`）合并确定性检查结果作为新维度评分上限，确定性缺陷进入判定 issues 与定向改写（`reviseScript`）；拆不出可用场景的剧本在自主 run 的剧本阶段拦停并给出原因，工坊 / run 的分镜规划也直接拒绝。

## Fixed

- 拆不出可用场景不再只在拆出 0 镜时报错：只有标题或只有台词的场景会在剧本阶段标出「不可拆」并停住。
