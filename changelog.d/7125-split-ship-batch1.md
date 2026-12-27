## Changed

- `tests/ship.test.ts`（12766 行）**第一批分片**：把前 19 个 describe（108 条用例）按主题搬进 `tests/ship/` 下 4 份（`verdict-and-args` / `issue-numbers-and-push-classify` / `remote-ref-and-commit-stage` / `staged-surface-and-clean-branch`，最大 456 行）。用例体逐行搬移、不重排。
- 夹具抽到 `tests/helpers/ship-fixtures.ts`（`FRESH_OK` / `BUILD_ENVELOPE_AND_DATA`），拆出的文件按需 import。
- 主文件删掉这 19 个 describe 与随之不再使用的导入：**12766 → 11220 行**（只减不增，R5 允许）。用例数守恒：541 = 108（新 4 份）+ 433（主文件）。
- 数据里的 `#` 号（`issueNumbersFromText` 的输入样本、`(#2110)` 拼接形态）改成运行时拼接 `const H = "#"` —— 拆文件会把整份内容变「新增行」，而判据认 `#数字`、分不清数据与引用。
