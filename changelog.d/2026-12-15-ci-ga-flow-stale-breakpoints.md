## Fixed

CI 判决链总图里两条「已知断点」已是假读数，按盘上现状改写。

- `--gh-logs` 的认领 sha：`pickPrClaimSha()` 现在只认那条 `pull_request` build 绑的预合并 sha，
  旧缺陷（拿 `pulls get-pull` 的 `data.head.sha` 当预合并 sha ⇒ 与 relay marker 恒不匹配）已修；
  总图把它从「已知断点」移进新开的 §8「断过、已修好的两处」，并同时留下那条**故意不修**的行为：
  HEAD 换过而 relay 未跟上时，旧 sha 那份属于上一笔，宁可念「读不到」也不冒充当前失败。
- `--diagnose` 的「下一动作」：旧话术指「补读权 / 送 `GA_CALLBACK_SHA`」两条走不通的路，现行口径由
  `ci-ga-verdict-hints.mjs` 的 `ownersDeniedLines()` 与 `ci-build-ga-readout.mjs` 一起守着（两者都不是
  下一动作）；总图同步改写并把交叉引用从 §7-1 指到 §8。
- 段落号随之调整：`.common` 锚点与 70m 预算取舍成为 §7-1 / §7-2，原「先自问三句」顺延为 §9。
