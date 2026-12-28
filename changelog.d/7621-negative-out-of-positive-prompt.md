## Fixed

- **负面词不再塞进正向提示词**：`buildShotPrompt` 的「避免 | <negative>」段整段从正向提示词里去掉（负面词只走负向口；十段结构里的第 10 段是分镜 JSON 的 `negativeHints` 字段，不是模型正向条件）；没有负向输入口的工作流不再把负面词改写成「无X」折进正向词（`negativeAsPositiveText` 删除），改为丢弃并在 `warnings` 里说明「负向词未生效：当前工作流没有负向输入口，N 项负面词已丢弃」。既有 `prompt` 里不再出现 `negativeHints` / 角色负向词的任一项。
