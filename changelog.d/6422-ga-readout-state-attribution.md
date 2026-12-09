## Fixed

- `GA 回调结论回读` 的「认不出归属」那一档不再把**没入账那一条的终态**当成自己的结论（#6422）：
  PR #6424 连跑三跑（`cnb-fk3-1k9d43jqo` / `cnb-q2s-1k9d4jr0g` / `cnb-lld-1k9d590it`）的
  `stage-0` 日志都是同一个矛盾形状 —— 上一行 `state=error ⇒ 还没判完`，下一行
  `结论：exit 2 —— 本跑那一笔认不出归属`。那个 `error` 属于**没入账的那一笔**（认不出 ⇒
  它不是本跑的结论），读者只会读成「本跑判了红、只是没认出来」。
- 修法：`readCallbackStatus` 在 `unverified` 成立时把 `state` 折成空串、原值另放 `rawState`；
  `unverifiedStatus`（判「跑完了没有」）与 `verdictFromStatus`（绿的放行）改读 `rawState`，
  红仍是「不许折」（别人的红不许拦本 PR 的合）。主流程结论行在这一档念
  「本跑那一笔认不出归属 ⇒ 没有可判的结论」，不再借用别人的 `state=`。
- 退码一个字没改：仍是 fail-closed 的 `2`（没判过、拦合）。归属链两环在 PR 档令牌上
  403（缺 `repo-cnb-history:r`，#3491）那一面不在本单射程内，本单只修读数自洽。
- 判据：`tests/ci-ga-verdict-readout.test.ts` 新增一组 5 条（读数不带别人终态 /
  认得出照旧 / 主流程结论行不念 `state=` / 两笔并存仍按别人的念 / `--json` 一行）；
  三条既有断言随读数口径改到 `rawState`。
