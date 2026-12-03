## Changed

- **PR 的 GA 回调时长上限改为 30 分钟**（ISSUE #5807，派发者口径）。CNB「GA 回调结论回读」
  的缺省轮询预算 `DEFAULT_BUDGET_MS` 70m → **30m**，`.cnb.yml` 该 stage 的外框
  `timeout` 75m → **40m**（包住脚本预算 + 进程开销）。#3593 那条「预算 ≥ GA 最坏路径
  （`heavy-gates` 60m + 回调 5m）」的不变式随之换成**量程窗**：脚本常量裸断 30m、
  两头钉 15m~60m，外框由 `no-platform-ci-config` 钉「包得住脚本预算、不贴 2h 上限」。
  - 取舍是刻意的：30m 比 GA 自己的最坏路径短 ⇒ GA 判据真跑过 30m 时，回读格先到点判
    「没判过」（fail-closed 红，红的是「没等到」不是「GA 判了红」）。换来的是 PR 在
    30m 上一定出结论，不再陪 GA 挂到它自己的 60m（现场：`cnb-59h-1k8sgoung-001` 的
    `GA 回调结论回读` 挂到 1.2h 才收）。
  - 退码三态（绿 0 / 红 1 / 没判过 2）与承重锚（`pull_request` build 的退码）一字未动。
