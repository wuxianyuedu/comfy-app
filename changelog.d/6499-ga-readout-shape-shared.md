## Fixed

- **`shapeOf` 的判据与它读的那份形状分处两地（ISSUE #6499 现场）**：`out.probe` 按契约交
  `{stageId, ok, lines, hit, stageName}`，而读数那一端在**话术模块**里 —— 两处形状一旦漂开
  （入口把别的对象递进来），`ok !== true` 恒成立 ⇒ 那一行「读的是哪一格 / 几行」的读数
  **恒空**（`(未标) · 没读到 content`），而没有任何执行者看得见这件事：`shapeOf` 自己的用例
  是手造输入的，形状永远对。

  改法：`shapeOf` 与 `isVerdictStageOf` 搬到 `ci-ga-verdict-owner.mjs` —— 它们读的就是
  `out.probe` 交出来的那一份对象，**判据与输入形状住在一起**；`ci-ga-verdict-identity-hints.mjs`
  只留话术（`shapeOf` 照旧转发，既有读者一字未改）。同批新增一条**端到端**用例：真跑一次
  `identityReadingOfCallbackLog`，把 `probe` 收到的那个对象原样喂给 `shapeOf`，断言读数
  念得出格 id、格名与行数。

  判据与退码一个字未改：认不出仍是 `2`（fail-closed 拦合）。
