## Changed

- `tests/ship.test.ts` **第五批分片**：`planCommands`/`deriveTitle`、`buildPullBody` 两条、`.env` 缺键读数、`readFreshnessState`/`freshnessDriftAdvice`/新鲜度分档、`main()` 单子动作、`--dry-run` 补关、`--diagnose` 共 11 个 describe 搬进 `tests/ship/` 下 4 份（最大 470 行）。用例体逐行搬移、不重排。
- **`PR 正文 diffstat`（819 行、33 个 it）本批刻意不拆**：两条切分路线（按 it 索引、按行数均分并对齐 it 边界）实测都会丢用例（33 个 it 只搬进 9～15 个），说明该 describe 内部有让行级切分失准的形状（it 内含两空格闭合行）。它留在主文件，下一批改用「按 it 声明行逐段提取 + 逐段核对 it 数」的方式处理。
- 主文件 6455 → 5397 行（只减不增）。用例数守恒：541 = 351（`tests/ship/` 26 份）+ 190（主文件）。
