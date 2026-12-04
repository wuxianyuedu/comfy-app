## Fixed

- **`pnpm ship --gh-logs pr:<号>` 不再拿旧 sha 的 relay 冒充当前 HEAD 的失败日志**
  （ISSUE #5890，现场见 issue）：同一张 PR 会累积多条 relay 评论，每条属于它自己那一笔
  提交，而本地读者此前只取「最新一条 marker」—— HEAD 换了、GA 还没搬完时，读到的就是
  上一笔 sha 的日志。现在 `pr:` 形态自动带上本地 HEAD 当目标 sha，命中时先念一行身份读数
  （`run <id> · sha <短 sha> · 与目标 sha 一致/不一致`，没给 sha 判据时也明说），
  不一致时**明说「当前 HEAD 无可用 GA 日志附件」并列出列表里现有的 sha**，
  不退回 GitHub 链路替它猜同一笔旧提交。
- 新增 `pnpm ship --gh-logs sha:<sha>`：按提交直取。CNB 站内先按 sha 挑 relay，
  缺席再走 GA 的 `workflow_runs` 列表按 `head_sha` 逐字比出这一笔的 run；
  两步都没有就报「当前提交无可用 GA 日志」（不是「日志取不到」）。
- **档位判定 `relayScopeOf` 收成一处**：`#3667` 的「按需全量 / 判红」那一跳此前在
  `renderRelayLogs` 与按需轮询两处各写一遍 `scope === "all"`。`renderRelayLogs` 随
  `sha:` 形态搬进 `ship-gh-logs-sha.mjs` 之后，`tests/no-platform-ci-config.test.ts`
  里那条「本地读者按 scope 呈现」的断言仍钉在主模块，于是 PR #5918 的平台门禁红在
  `test-gates` 上（`expected '#!/usr/bin/env node…' to contain 'meta.scope === "all"'`）。
  现在判定只写一份并导出，主模块转出去，按需发起方 import 同一个函数；断言改读
  那一份实现，并顺带钉住「按需发起方不许再自己判一遍字面量」。
