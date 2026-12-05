## Added

- **Dependabot 单也每天有一条巡检读数评论**（ISSUE #6059）。此前 code scanning 的单子
  每天会多一条「巡检读数」，dependabot 的单子没有 —— 差别不在代码重复，在同一条判断：
  code scanning 的正文带「最近一次 CodeQL 分析 commit / 时间」，分析每跑一次就变，
  于是正文被判定为「变了」、刷新时顺手追加一条读数评论；dependabot 正文只随**告警集**
  变（数据时点取告警的 `updated_at`），告警没变就一声不响，读者分不出「今天没变化」与
  「这一格根本没跑」。
  - 新增 `renderDailyReading()` + `planDailyReadings()`（`ci-dependabot-triage-model.mjs`）
    与独立阶段 `runDailyReadings()`（`ci-dependabot-triage.mjs`）：**每张仍 open 的单、
    每天一条**读数评论（告警数 / 告警数据时点 / 巡检时刻），正文仍只随告警集变。
  - 幂等键是**北京日期**（`beijingDateKey()`）：排班是北京 03:00 = UTC 前一天 19:00，
    按 UTC 日期算会让相邻两跑撞键或被拆成两天。同一天重跑 ⇒ 查到 marker 就跳过（记
    `readingsSkipped`），次日 marker 自然变化、再发一条。
  - 三条边界：本跑正文**刚刷新过**的包不再补（刷新评论已说过今天的读数）；评论列表
    读不全时**不判「今天没发过」**（否则评论只增不减）；读不全 / 写不进去都归
    `CODE.WRITE_FAILED`，与本档其余失败同一条出口。
  - 回归：`tests/ci-dependabot-triage.test.ts` 新增 11 条（日期键时区 / marker 一天一条 /
    只补 open 单 / 刚刷新不重复 / 编排层发·跳过·读不全·写失败·dry-run 五态）。
