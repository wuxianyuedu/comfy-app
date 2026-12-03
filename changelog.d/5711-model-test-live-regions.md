## Fixed

- **测试模型：异步错误、通知与执行日志补上实时播报**（#5711）：此前生成
  失败与上传提示只是普通 `<p>`，读屏用户只有主动浏览才能发现；流式日志也
  没有 `log` 语义，生成过程中无法感知新行。
- 生成失败改为 `role="alert"`（assertive）立即播报；「已取消」与成功 / 一般
  通知改为 `role="status"`（polite），不冒充错误抢读。
- 执行日志容器改为 `role="log"` + `aria-live="polite"` +
  `aria-relevant="additions"`：只播报新增尾部，历史行不整屏重读；关掉自动
  滚动只停滚动跟随，不抢焦点、保留用户阅读位置。
- 回归判据：`ModelTestLiveRegions.test.tsx`（错误 / 已取消 / 成功通知 /
  错误通知的角色与 aria-live）；`ModelTestResultPanel.test.tsx`（log 活区
  属性、新增行追加、历史行保留、关自动滚动不 scrollTo 不抢焦点）。
