## Fixed

- 硬一致性门禁与视觉圣经不再是空壳：角色卡经 `normalizeBibleAsset` 归一为圣经资产，新增 PNG 色板直方图命中读数生产者，并将 `promptLintIssues` 接进分镜评审；面板与 MCP 只读工具 `workshop_check_consistency(sessionId)` 消费同一份读数。
- 「未实现」（人脸 / 道具 / 画风 embedding 评测器、表情包锚点）与「没量到」（缺图 / 解码失败）分开表达，都不冒充通过；不产出伪造相似度。
