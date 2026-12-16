## Fixed

- **window_room 推荐机位留出运镜余量**：原机位离后墙 0.1m，`pull` 默认 0.6m 会穿墙、整镜只剩墙面。改为 y=-1.5、18mm 广角，`pull` 后仍在室内；冒烟用「室内 + pull」验证 `SMOKE PASS`。运镜与墙的余量属数据问题，中期由预设 `moveHeadroom`/QA 告警兜底（另立案）。
