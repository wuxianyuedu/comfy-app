## Fixed

- 修复工坊 MCP 的 stdio / http 两个入口在加载期因 server-only 抛错起不来：run 状态读取与活性上报改走 bridge 自己的 workshopDb，并补静态图判据与真实入口冒烟用例。
