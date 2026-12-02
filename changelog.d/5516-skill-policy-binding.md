## Added

- Skill 策略绑定数据层（ISSUE #5516 / #5486 G-AG）：`skillPolicyFor` 按「项目 + 系列 > 单维 > 全局默认」解析生效策略、同级取最高版本；`skillPolicyChain` 返回命中链供变更追溯。run 状态流转仍以现有引擎为唯一事实源，MCP 只做薄适配。
