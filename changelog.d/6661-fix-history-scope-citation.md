## Fixed

- **更正 GA 回读族的引用出处与侧别措辞（#6661）**：`repo-cnb-history:r` 那句「在 PR 事件上没有开关可改」
  此前全仓 27 处挂的是 **`#3446`，而 `#3446` 是一个 PR**（标题「补回 Go net / connectex 的 egress 回归用例」，
  与令牌 scope 无关）—— 不是编号：`cnb issues get-issue --number 3446` 无记录、
  `cnb pulls get-pull --number 3446` 存在（同批 `#3445` / `#3448` 也只作为 PR 存在），
  错法是**把 PR 号当 issue 号引**，结果这句话在本仓变成一句无法复核的引用。
  权威出处改成 **#2551 §13.10.16 那张实测表**（`事件=pull_request` 的裸 HTTP 读数，
  `repo-cnb-history` 一行「未获授权 · 平台点名缺 `repo-cnb-history:r`」）+ 官方
  `build-in-env.md` §CNB_TOKEN「权限按事件可信度分档」。
  另在规范文档两处补上侧别限定：**`repo-cnb-history:r` 是 CNB 侧 PR 事件注入令牌（`CNB_TOKEN`）的事，
  与 GA 无关** —— GA 只是结论的另一侧，串台会让人去翻 GA 的权限配置（那儿根本没有这枚 scope）。
  改面：`.cnb.yml` ×1、`docs/standards/13-提交与-code-review.md` ×2、
  `scripts/ci/ci-ga-verdict-{evidence,fold,hints,owner,probe,status,verdict}.mjs` ×18、
  `scripts/ci/ci-token-scopes.mjs` ×1、`tests/ci-ga-verdict-readout.test.ts` ×4、`tests/ci-token-scopes.test.ts` ×1。
  **判据与退码一个字未改**：`prTokenLacksHistoryScope()` 与 #6606「PR 档不发构建列表查询」的实质
  正是这张实测表支撑的，本单不撤；话术断言（`toContain("没有开关可改")` 一族）逐条仍绿。
  历史 `changelog.d` 碎片（#6452 / #6538 / #6606 那 3 份里的 `#3446`）**不改** —— 那是当时决策的记录，
  改掉等于伪造历史，更正落在本条与本单正文。
