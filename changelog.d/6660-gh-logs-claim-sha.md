## Fixed

- **`pnpm ship --gh-logs pr:<号>` 的认领 key 改用那条 `pull_request` build 绑的预合并 sha**
  （ISSUE #6660）。过去认领链第一跳读 `pulls get-pull` 的 `data.head.sha`，而那**实测是源
  分支头**（PR #6595 现场：`head.sha=e7cc7002…`，GA relay marker 写的是预合并 sha
  `6ea2e03b…`），两者「同树不同 sha」⇒ 恒 `sha-mismatch`，日志明明挂在同一张 PR 上却读不到。
  同一枚错字段也喂着按需派发的 `GA_LOG_MERGE_SHA`，于是派发出去的那一条同样归不上任何一笔。
  现在认领与派发同源、只剩 `readPullMergeBuildSha` 这一个取数口；取不到就回 `null` 并如实念
  「这条日志不会归属任何一笔」，由读者退回「PR 上最新一笔 relay」（那条支路一直都在，只是被
  错的 `want` 挡住了）。`readPullMergeSha()` 连同它的错口径一并删除 —— 留着它就会有人再接一次。
- 新增 `tests/ship-gh-logs-claim-sha.test.ts`：钉住「PR 详情的 `head.sha` 不进认领链」，
  并且**认领出来以后真的读得到附件**（gzip+base64 走完整解码链，不是只比对一个字符串）；
  另有一格证明「build 取不到 ⇒ 回 null ⇒ 仍读得到 PR 上最新一笔」。
- 受影响的既有夹具按新口径更新：`ship-gh-logs.test.ts` 与 `ship-ga-logs-on-demand.test.ts`
  的假执行者区分 `get-build-logs --event pull_request`（预合并 build）与
  `--event api_trigger_ga_logs`（去重那一读），并断言认领链**一次都不打** `get-pull`。

## 不改的两处（同一单里的另外两个坑，结论是「already safe」）

- `cnb assets get-files -v` 应答带 BOM：`ship` 自己的读回走 `cnbJson`，它从第一个 `{` 起切
  再 `JSON.parse`（`scripts/ship/ship-exec.mjs`），BOM 落在切点之前 —— 受影响的只有手工
  `node -e` 那种整份 `JSON.parse` 的写法。
- `--fetch-issue` 在 `list-comments` 没答时：既有实现早就「带 warn 继续、正文优先落地」，
  评论缺席不会连带把正文丢掉。
