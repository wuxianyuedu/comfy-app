## Fixed

- GA 回调判定格不校验 PR 号同源，别人那笔的 `failure` 会把本 PR 的整跑判红（#6369，#6365 现场）：
  `cnb-4lm-1k9b0sjh2`（PR #6365）唯一的红格是 `stage-0 GA 回调结论回读`，而那一跑
  `stage-0` 收到的回调逐行是 `pr=6367`、`sha=029f716a`（#6367 那笔）——
  `conclusion=failure` 属于另一张 PR，却被折成了 #6365 的判决。同一 sha 重跑时 GA 侧
  恰好是绿的，这一格又读到 `success` ⇒ 读数随「最近一次送进来的回调」漂移。
- 根因：`GA 结论判定` 的 `role=callback` 分支只认 `GA_VERDICT` 就折退码，脚本算出的
  `sha_check` / `target_check` 两份身份读数**只打印、不承重**；而 `sha_check` 本来就
  分不开这一形（回调绑的 sha 就是它自己那条 build 的 sha，天然 match）。
- 修法：`role=callback` 分支加同源校验，两条并入「没判过」（退 `2`，不是 `1`）：
  `sha_check=mismatch`（`GA_CALLBACK_SHA` ≠ `CNB_COMMIT`）与**新增的**
  `pr_check=mismatch`（`GA_PR_NUMBER` ≠ 平台注入的 `CNB_PULL_REQUEST_IID`），日志点名
  `callback not of this run: pr(6367 != 6365) -> ... wait for this run's callback`。
  折 `2` 而不是 `1` 是刻意的：别人的红折成本 PR 的红 = 拿别人的失败拦合，别人的绿折成本
  PR 的绿 = 更坏的放行。任一侧缺席（这一档平台不注入 `CNB_PULL_REQUEST_*`）⇒ 照旧折结论，
  不把「比不了」判成「不同源」（否则每一跑都退 2、判决链整条断掉）。
- 判定逻辑抽出 `scripts/ci/ci-ga-verdict-judge.mjs`（Node 侧可测那份），`.cnb.yml` 内联
  的 sh 是另一份；两份**同输入同输出**由 `tests/ci-ga-verdict-judge.test.ts` 当场对拍
  （把 `.cnb.yml` 那段 script 抽出来喂同一批 13 组输入，逐行比日志与退码）。
- `ci-ga-verdict-readout.mjs` 补「这条红是谁的」读数（#6369 期望 2）：判红 / 判绿都念念
  `context` · 回调 build 的 sn · 它绑的 sha · 写入时刻 · 是不是本跑 —— 这几件本来就在
  手上（`readCallbackStatus` 会把 status 项的 `target_url` 认成 sn，归属链已经查过一轮），
  此前却要翻另一张单子的日志才拿得到。只读：不改三态、不进 `--json` 那一行机器读数。
