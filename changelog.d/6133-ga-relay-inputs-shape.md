## Fixed

- **`pr-gate.yml` 的 relay step 不再读 `workflow_dispatch` 专有的 `event.inputs`（ISSUE #6133）**：`GA_LOG_SCOPE` / `GA_LOG_RUN_ID` 两行过去写 `github.event.inputs.*` —— 那个键只在 `workflow_dispatch` 上存在，在本文件的另两种事件上求值即被 GitHub 判 `Unrecognized named-value`，**整份 workflow 校验不过 = 镜像仓里 pr-gate 根本不存在**，而 CNB 侧只看自己的流水线 ⇒ 派发成功、GA 却没有 run，PR 上只看到 `GA 回调结论回读` 站内回读 `state=error`。这一处与 #6124 是同一个病灶的两批修法，`#6131` 合并后在主干上先落地；本分支让位那一版（同一 fix / 同一判据不在两处各写一遍），只把注释里的 ISSUE 号补成 `#6124 / #6133`，说清这一行是被同一步的邻居一起改过一轮才收成现在这样。
