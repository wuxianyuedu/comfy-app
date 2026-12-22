## Fixed

- `ship-poll.mjs` 轮询取数带 `--sha` 定向枚举：此前只读 `get-build-logs` 第一页（默认 page-size 30），CI 已绿等合并的 PR build 老到掉出第一页窗口 ⇒ `pickBuildForSha` 恒 null ⇒ 连续 10 眼「还没解析到 build」落 CI_PENDING，merge / close-issue 两格执行不到（同一 PR `--status` 却读得到绿——它自己翻页）。平台侧按 sha 过滤后窗口不存在，没起跑就是真空列表，既有话术与退码不变。
