## Added

- **回读格认得出「这一行比本跑还老」（#6624）**：网页点「重新构建」不改分支 tip，而预合并 sha 是
  「分支 tip ⊕ 目标分支」的函数 ⇒ CNB 复用**同一枚合成提交**，于是上一跑那笔回调写的终态行在 sha 上
  与本跑逐字相同 —— `belongsToOtherRun`（比自报 PR 号、比绑的 sha）两层全都分不出来。现网样本
  （PR #6571 · 重建 `cnb-uqb-1k9l82tsj`，13:46:40 起跑、**33s** 收工）：
  ```text
  L17 …cnb/api_trigger_ga_verdict：state=error ⇒ 这一笔没有可用判决（已是终态，已等 0m / 预算 70m）
  L20   回调 build=cnb-02k-1k9l3ufqb · state=error · 绑 sha=(未标) · 本跑 sha=337450e8
  ```
  而 `cnb-02k…` 是 12:32 那一跑的回调；同一时刻 GA 侧新派发的 run 48981600142 **还在跑**
  （conclusion 为空）—— 这就是「GA 那边还在跑，cnb 这边已经判结束了」。
  `readCallbackStatus()` 于是多交一枚读数 `stale`（`{sn, state, at}` / `null`）：判据是行自带的
  `updated_at` 早不早于本跑回读格的起始（`deadline − budgetMs`，由调用方经 `evidence.runStartMs`
  传入）。`runStartMs` 缺席或那枚时间读不出（空 / 非 ISO）⇒ 一律 `null`，行为与改动前逐字相同。
- **只说不摘行，是实测定的**：本单一度实现成「早于本跑 ⇒ 当没有这行」，跑整套撞掉 **33 条既有契约**
  （#6477 那一族钉的就是「本笔已终态 + 归属结构性读不出 ⇒ 一眼收工」）。根因写进 `makeStaleRowWarner`
  的文件头：PR 档上回读格**没有第二枚分辨器** —— 本跑早到的判决与上一跑的旧判决，除时间外读数同值。
  真要修得让每一跑有自己的对号证据（派发侧送 `GA_CALLBACK_SHA`，或平台重建时换掉预合并 sha），
  那是 #6369 / #6437 那一族的方向，不在这里靠改严判据换。
- 于是这一格做能做实的那一半：**念出「手上的结论可能是旧的」+ 唯一有效的下一步**（推一笔换 tip，
  `pnpm ship --rerun-ci`；再点重建只会再看见同一行）。每跑只说一次、`--json` 那一档一个字不掺，
  策略连话术一起住 `ci-ga-verdict-hints.mjs` 的 `makeStaleRowWarner()`（回读格本体已贴着
  `max-lines` 余量，追加话术的方向就是往外搬 —— 见 #6491）。
  **判决、退码、预算、三态出处一个字未改。**
