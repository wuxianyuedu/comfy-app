## Fixed

- **`GA 回调结论回读` 不再对一笔「再也不会动」的回调 build 把 70m 预算走满**（ISSUE #6506）：
  现场（PR #6499 · 回读格 `cnb-9m9-1k9i0sfsk` · 回调 `cnb-kfc-1k9i2k1qh`）那一笔
  `Pending` 12 次之后转 `State=Failed`，`updateTime` 96s 里 13 眼一个字都没变，而回读格
  每一眼念的仍是「回调 build 已建档、尚未跑到结论判定（排队/启动中）」，一直念到预算
  收工退 `2` —— 它再等也不会写新日志。

  判据只有一条：**同一笔回调 build 上 `sn` / 流水线级状态 / 逐格 `id=status` 串连续
  `STALL_POLLS`（18）眼一个字都不变**；`Running` 那一枚在场**一律不重跑**（那是「正在写日志」的正面证据，
  慢不等于坏），四枚全空（读不到，403 / 执行者缺席）也**不计数** —— 「没读到」不许被当成
  「没在动」，否则它就是一条自己重跑自己的放大器。

  重送走 `sendCallback()`（派发那一跳**同一份**请求形状，§12.18）：绑的仍是同一个预合并
  sha，送的是 `GA_VERDICT=rerun` 而不是任何一档结论 ⇒ 读回侧判「这一笔还没跑完」照旧等，
  而回调 build 重新起一遍就把日志写全了。**一次也不改判决**：重送失败、或重送之后仍然
  不动，照原路走满预算退 `2`（fail-closed 拦合）；次数上限 `MAX_RERUNS`（2）与「每两次
  之间隔满一轮」那道准入条件都只是防它变成「每 10s 起一个 build」。

  ⚠️ **第一版拿 `updateTime` 当「最后写入时刻」，而那一枚在应答里根本不存在**
  （#6506 现场复核：`get-build-status` 的 `pipelinesStatus[]` 只有 `id` / `name` /
  `status` / `duration` / `stages` / `labels` / `ip`）—— 本机与线上都恒读不到 ⇒ 签名恒空
  ⇒ 判据一次都不会触发。现在签名只用平台真的答得出来的那两枚：流水线级 `status` 与逐格
  `id=status` 串（从「一格都没起」到「哪一格在跑 / 哪一格挂了」每一次都在变）。

  累计 / 准入 / 该不该三件事的**先后本身就是判据的一半**，所以它们只有一处实现
  （`ci-ga-verdict-rerun.mjs` 的 `rerunDecision()` 与 `handleStall()`）—— 散在轮询链里时
  最容易写成「重送之后归零」，而 `sn` 要过几十秒才会换，于是第二眼立刻又「连续 18 眼
  没动」（实测每秒一眼的一轮把它刷成了每 18 眼重送一次）。回读格只交读数、接回累计。

  同批：`scripts/ci/ci-ga-verdict-rerun.mjs` 与它的用例 `tests/ci-ga-verdict-rerun.test.ts`
  进执行者台账的 `notGates`（模块件、没有自己的判决）；回读格本体的行数仍在
  `max-lines` 的余量以内（`ci-ga-verdict-readout.test.ts` 那一条现算）。
