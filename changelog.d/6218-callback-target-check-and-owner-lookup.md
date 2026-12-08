## Fixed

- 回调 build 那行身份读数 `target_check` 只有 `bound|other-sha|unbound`，而 `unbound`
  把两件事混成一个读数：「平台没给」与「派发没带」（#6218）。这一档跑在 `api_trigger*`
  事件上、平台**不注入** `CNB_PULL_REQUEST_*`（连 `CNB_PULL_REQUEST` 都缺席），于是
  `CNB_PULL_REQUEST_MERGE_SHA` 恒为空 —— 光看它分不出「平台形态」还是「派发漏了」。
- 补内容：能分开这两件事的只有**本 build 自己的绑定 sha**（`GA_CALLBACK_SHA`，即派发
  请求体的 `sha`）。判定脚本改念五档：`no-sha`（两边都空）/ `unbound`（派发侧没带）/
  `merge-env-absent`（平台形态，不必再查）/ `other-sha` / `bound`。前两种指向「去核 GA
  收尾 job 的读数」，第三种指向「平台就是这样」。只加日志，三态退码与 `GA_VERDICT`
  折叠一字未动。
- 同一格的上游一并收口：归属链第一环 `readCallbackOwners()` 从「翻三页构建列表」改成
  **按构建号定向查**（`build get-build-logs --sn <构建号>`，实测应答就一条记录、字段与
  列表档逐字同形），翻列表退到只兜底。原因不是性能而是覆盖：列表按创建时间倒序，老 PR
  的回调会被别的 PR 的回调挤出三页，而「证据取不到 ⇒ 照旧入账」届时会把一条**别人的
  旧判决**记成本跑的结论。定向查按 `target_url` 那串 sn 去问，只碰这一张 PR 的回调。
  认不出（没答 / 没这条记录 / 解析不出）⇒ 回空串并退回翻页；异常就地折成空串。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增 #6218 三组（定向查命中即止 / 没答才
  翻页 / 坏掉不抛）；`tests/no-platform-ci-config.test.ts` 的判决回调那格改判五档齐全。
