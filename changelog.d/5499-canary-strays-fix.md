## Fixed

- `eslint-gate-canary` 的根级临时配置 `oxlint.canary-sabotage-<stamp>.mjs` 在并发块里
  被 `scripts-typecheck-ratchet` 的 strays 判据误判为残留（ISSUE #5499）：原有的
  「同跑兄弟件」豁免只认 `scripts/lint-canary-*/` 目录，认不出落在仓库根的临时配置。
  现在 canary 把文件名前缀提成 `SABOTAGE_FILE_PREFIX`，用例从它源码对账取回，并同时
  豁免「根 · `.mjs` · 无子目录」的临时配置（正/负控覆盖别处同名文件不豁免）。
  不抬超时、不放宽 strays 判据；canary 的 `finally` 清理保持不变。
