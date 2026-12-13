## Fixed

- **新增的 `.cjs` 门禁共用件没进 `typescript/no-var-requires` 存量挂账，PR 上 lint 那格当场红**（ISSUE #6511 现场）。

  症状：`chore/r5-shrink-ratchet-6511` 的每一跑都红在 `lint` 一格，与代码改动无关：

  ```
  ##[error]scripts/gates/file-size-ratchet.cjs:16:23: Require statement not part of import statement.
  Found 0 warnings and 1 error.
  ```

  同目录 100 多份 `.cjs` 门禁脚本同样写 `const x = require(...)`，却一份都不报 ——
  差别不在文件内容，在 `scripts/lib/oxlint-full-ruleset-stock/no-var-requires.mjs` 那份
  **逐字路径**的存量挂账名单（ISSUE #6455 的「开规则 + 按文件挂账」口径）：名单里的文件
  规则置 `off`，新增文件**不自动继承**（这是该口径的设计意图 —— 新代码必须遵守）。

  根因：新增判据件时 `check-file-structure.cjs` 的挂账行照旧，但新文件自己没登记一行。

  修法：按既有口径给这份文件补一行挂账（`1` 处，与 `require` 的实际处数一致），
  不摘规则、不改判决面、不给 `.cjs` 加整类豁免。清账那一步（把 `require` 换成
  ESM 形态）留给该文件自己的下一批，照名单注释的口径「清一份删一行」。
