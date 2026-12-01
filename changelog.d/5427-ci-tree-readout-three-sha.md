## Fixed

- 判决面读数「读取的树」补齐三方 sha 对账（ISSUE #5427）：`HEAD` / `tree` / 名义 `run` /
  `PR 顶端` 逐字念出，认不出关系时直说「判的不是 PR 顶端，别把红读成 PR 的红」。
  此前 GA 的 PR 档上 `CNB_COMMIT` 从不注入，这条读数一律写成「非平台检出」，把所有 GA
  跑都归进「本地」那一桶 —— 一条「前一笔提交红、后一笔已修」的分支会被读成「改完了却没
  重跑 CI」。
- `pr-gate.yml` 四个门禁 job 的配方 step 显式注入 `MIRROR_PR_HEAD_SHA` / `MIRROR_RUN_SHA`
  / `MIRROR_MERGE_SHA`（payload 的 `cnb_commit` / `head_sha`），后面的判据格才读得到。
- 新增 `scripts/lib/sha-shape.mjs`：sha 形状判定与短形式的单一定义点（`ci-run-tool` 与
  `ci-mirror-recipe` 此前各写一份）。
