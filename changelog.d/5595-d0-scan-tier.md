## Changed

- D0 形态前置档只保留秒级判据：CHANGELOG 碎片 / 环境变量契约 / 每档都有主 / UI-逻辑分离 / 零消费导出 / 视图层取数 / 故事面 / import 别名这 8 条全库扫描原样移到 D 组（慢机实测合计 323s），命令与判据一字未改；推送那一跳的 `check:premerge` 与平台重档照旧执行。注册表两名单同批移动，`tests/commit-gate-tier.test.ts` 钉住「不在本地档、仍全量在场」，`tests/ship-preflight-d0.test.ts` 的 D0 最小面改点仍留在 D0 的秒级判据；规范 §13.5.8.2.1 / §13.5.25 同步。#5585 的 commit 预算保留为「测量没发生」兜底，不再是让提交变慢的机制。
