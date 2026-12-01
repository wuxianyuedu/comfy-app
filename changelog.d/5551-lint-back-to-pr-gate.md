## Fixed

- **全量 lint 回到 PR 档**（ISSUE #5551）：GA `pr-gate.yml` 的 `typecheck-db-format` job 新增
  `ESLint 零警告` 一格（`pnpm run lint`，与每日档逐字同一份）。此前它只在 GA 每日档跑
  （北京时间 01:37），任何 PR 合入前都**没有**全量 lint 判决面 —— `#5539` 与 `#5551` 两条
  存量红就是同一根因的两次现身，红在 master 上活到下一次每日跑才被看见，暴露窗口最长 24h。
- 撤档的前提已消失：2026-10-19 撤出 PR 的读数是 **eslint + `eslint-plugin-boundaries`** 时代的
  （节点侧 256~274s、挂满过 20m 与 8640s；#4904 诊断出大头是 boundaries 插件建整棵依赖图，
  占规则执行时间 ~90%）。`#3157` 起 lint 是 oxlint 单档，2026-12-01 本机实测 `pnpm run lint`
  **20s**（`18.8s on 3375 files`）。它落在已经装好依赖的那一格 ⇒ 零新增装机成本、不新增 job。
- 每日档那一格**不摘**：PR 档判「这个 PR 能不能合」，每日档判「今天的 master 全量健康」。
- 登记面同批改了四处（否则「档位说一套、配置做另一套」）：GA `pr-gate.yml` 新增该 step、
  `GATE_TIER_LEDGER` 的 `ga-pr` 段补一条、`PR_MOVED_TO_DAILY` 摘掉 `ESLint 零警告`、
  `.cnb.yml` 的 `COMFYAPP_CI_GATES` 注释补明它为什么不在本站清单里。规范 §13.5.25 同批落档。
