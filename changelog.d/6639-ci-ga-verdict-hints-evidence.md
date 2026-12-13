## Added

- **GA 判决族第二批直连判据：话术与取证解析**（ISSUE #6639）：承 #6634 的同一形状，把
  `ci-ga-verdict-identity-hints.mjs`（`missReasonOf` / `identityLine` / `identityMarkLines`）、
  `ci-ga-verdict-evidence.mjs`（`prNumberFromEventUrl` / `mirrorCandidateSns` /
  `readDispatchEvidence` 入口守卫）与 `ci-ga-verdict-hints.mjs` 的两枚零覆盖出口
  （`buildNo` / `makeRunWindowObserver`）钉住，共 26 条。话术在这里就是下一动作，所以三种
  「没读到」必须分得开（`(denied)` / `(no-content)` / `(no-line)`，后者的正文还要再分「确有
  那一行、只是判据没认下」与「真没有」）、`(no-content)` 要同时给出「已过清理期」与「还没
  跑到判定格」两种相反成因、`--json` 档一个字不吐。只加判据，不改实现。
