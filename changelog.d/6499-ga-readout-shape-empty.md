## Fixed

- **`GA 回调结论回读` 那一行「读了哪一格 / 几行」的读数是空的（ISSUE #6499）**：
  连念三遍 `stage-0 · 没读到 content`，而同一跑 `get-build-stage` 回得来正文。

  现场（PR #6499 · 回读格 `cnb-dap-1k9hei6ee` 的 L51–L56）：

  ```
  [ga-readout] 自报身份：build cnb-u38-1k9hepfvb ⇒ 没认出来（那几格只回了骨架、没读到日志正文） · stage-0 · 没读到 content
  ```

  **根因是两处形状对不上，判据本身没有错**：`identityReadingOfCallbackLog` 的
  `out.probe` 按契约交 `{stageId, ok, lines, hit}`，而回读格把**整个回调参数**递给
  `shapeOf` —— 那四枚一个也不在 `one` 上，于是 `ok !== true` 恒成立、读数永远落在
  `(未标) · 没读到 content`。`shapeOf` 自己的单测抓不到这一形（它手造的输入形状
  永远是对的），必须走端到端才看得见。

  改法不是补一句类型断言：把 `shapeOf` 搬到 `ci-ga-verdict-owner.mjs`（判据与
  `out.probe` 的契约住在一起，形状漂了当场红），并新增一条**端到端**回归 —— 真跑一次
  `identityReadingOfCallbackLog`、把它交给 `probe` 的那个对象原样喂给 `shapeOf`，
  断言读数念得出格名与行数。

  判据与退码一个字未改：这一枚只改读数，认不出仍是 `2`（fail-closed 拦合）。

  同批补一处**新增即阻断**的红（GA `重档静态判据` 那一格）：上面「把 `shapeOf` 搬进
  `ci-ga-verdict-owner.mjs` + 那三段话术出口挤进 `ci-ga-verdict-verdict.mjs`」的改动带进来
  4 行英文 JSDoc —— 两枚 `@param` 类型块里各两行 `attributionLines: (status: any, …) =>
  string[],` 这种签名行（判据口径见 §12.4.6：行内连续英文词 ≥3 且含虚词/动词即判英文）。
  注释语言硬闸没有基线也没有 `--update`，新增即退 1，于是这一条从「搬位」变成了
  「任何 PR 都红在那上面」。改法是把那 4 行签名折成一句中文（三段出口仍逐个点名，
  类型签名本身在代码里有出处，不在注释里留第二份）。判据一字未动。
