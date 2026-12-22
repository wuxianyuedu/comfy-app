## Fixed

- GA 自动档 relay marker 的第二身份 `head_sha=` 改取 `client_payload.cnb_commit`（源分支头），不再取 `client_payload.head_sha`（平台合成的 merge 提交，镜像工作区 HEAD）—— 后者与本地 `pnpm ship --gh-logs pr:<n>` 的认领口径（CNB `pull_request` build 那一行的 `sha`）恒不相同，写进 marker 也认领不上，于是 `sha-mismatch` 与随之而来的「为拿日志按需重跑一次整条 GA 判据」一跑没少。判据 `tests/ci-ga-trigger-map.test.ts` 把「取哪一枚」钉住（写回 `head_sha` 当场红）。
- `pickRelayForSha` 的 `shas` 读数两个身份都收（`sha=` 与 `head_sha=`）：`sha-mismatch` 那一行是读者唯一能看的东西，只列 `sha=` 时「第二身份写在了另一个 sha 上」在三行读数里一个字都露不出来。
