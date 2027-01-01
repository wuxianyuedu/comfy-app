## Fixed

- **`pnpm gates:roi` 缺平台缓存时自动拉取重档样本**：默认路径在
  `.tmp/timing/comfy-platform-heavy-timing.json` 缺失时自动调用 `refreshHeavyTiming()`，从最近一次
  未过期的 GA `pr-gate-heavy-gates` 产物拉取并落盘，再读回合并三份来源；自动刷新过程日志写 stderr，
  `--json` 的 stdout 仍是纯 JSON。新检出或换机器无需先手工执行 `pnpm gates:roi:refresh`。
- 自动刷新失败（缺令牌 / 没有可用产物 / 网络失败等）仍保留「平台重档样本缺失」与
  `pnpm gates:roi:refresh` 提示并附失败原因，不把缺样本折成 0ms；可用 `--no-auto-refresh` 或
  `COMFY_ROI_NO_AUTO_REFRESH=1` 关闭自动拉取（离线 / 确定性测试）。
- 规范《CI 门禁与失败排查》的门禁 ROI 一节补充默认自动刷新链路与关闭方式。
