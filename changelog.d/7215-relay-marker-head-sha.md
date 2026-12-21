## Fixed

- GA 自动档 relay marker 补写第二身份 `head_sha=`（源分支头，可缺席）：此前 marker `sha=` 恒绑预合并 sha，与本地 `--gh-logs` 的源 sha 认领口径恒不匹配 ⇒ 自动档判红日志一直认领不上，每次都误发起按需重跑。本地 `pickRelayForSha` 按 `sha` / `head_sha` 任一命中认领；老 marker 缺字段逐字兼容。
