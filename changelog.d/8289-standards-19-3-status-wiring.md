## Fixed

- 19 章 §19.3「数字 ⇄ 执行者 ⇄ 状态」状态列按现役接线改正：patch coverage 记为 PR 档硬闸
  （`--strict 60`），「仓库内容不留 tracker 号」记为全仓读数档、改动面硬闸（pre-commit D0 `--staged`）；
  §19.7 已确认的 patch coverage 一行移出待确认表。
- 新增 `tests/standards-19-3-status-wiring.test.ts` 做状态列 ⇄ 现役接线双向对账：标硬闸的行
  必须能在三处接线之一找到执行者，真实接线的判据不得标「仅评审 / 读数档」；§19.6 登记该义务。
