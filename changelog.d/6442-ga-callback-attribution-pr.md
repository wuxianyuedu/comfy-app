## Fixed

- `GA 回调结论回读` 的归属判据不再拿「回调 build 绑的 sha」比「本跑预合并 sha」（#6442）：
  回调 build 绑的是**合并态**那个合成提交（现场 `sha=6bdbab32`、`commitTitle` 是
  "Merged <head> into <base>"），而本跑的占位预合并 sha 是另一个值（`39f8699b`）——
  拿它们做等号，本跑那一笔**必然**被判成「别人的」，回读格于是永远读不出「这笔就是本跑的」。
- 判据改成三层，只认回调 build **自报**的字段：① `title` 里 `(#<PR号>)` / `eventUrl` 里
  的 PR 路径带号时按号认亲（带号且不是本跑 ⇒ 别人的；带号且是本跑 ⇒ 入账，sha 不同源
  不影响）；② 没带号才退回 sha，比对「本跑预合并 sha」与「本分支头 sha」两者任一；
  ③ 什么都没读到 ⇒ 照旧入账（证据缺席不替读者判）。归属表随之从 `sn → sha` 扩成
  `sn → {sha, title, eventUrl, pr}`，老的纯 sha 串形态逐字兼容。
- `attributionLines` 的归属结论**与 `belongsToOtherRun` 共用同一判据、同一顺序**，
  并补念回调 build 自报的 PR 号 —— 一处折 2、另一处说「缺 sha 读数」的自相矛盾收掉。
- 退码口径一个字没改：没结论仍 `2`（fail-closed 拦合），红仍是红、绿仍是绿。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增两条（自报 PR 号时 sha 不同源也认得出
  / 归属与身份读数同源都念「本跑」），四条既有断言随归属表形状改到新形态。
