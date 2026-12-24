## Added

- **动画评审量表与阈值判定（#7050）**：评测量表从 TS 常量搬到 `src/lib/production/review-rubrics/*.json`，加载时校验版本、`appliesTo`、维度 key 与锚点；新增 `shotImage-anime-v1`（脸部完整度 / 线条质量 / 角色一致性 / 手部 / 透视与背景美术 / 赛璐璐着色六维），`type: "animation"` 项目默认选用。视觉评审的 `pass` 改为「模型判定 + 硬维度阈值」双闸：脸部 / 手部 / 角色一致性任一低于 3 分或缺失即判不过；旧结果的 `rubricVersion` 仍可回看。同步更新产品规格与提示词硬性判据说明。
