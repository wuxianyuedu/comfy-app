## Changed

- `tests/ship.test.ts` **第六批分片**：`--new-issue` / `--rerun-ci`（两格）/ `--stage-log` / `--result` / `--status`（三格）/ `--dry-run` 补关 / `staleBaseReading` / `noCommitModes` / 本地同步结论等 16 个 describe 搬进 `tests/ship/` 下 6 份（最大 455 行）。用例体逐行搬移、不重排。
- 主文件 5160 → 3186 行。用例数守恒：541 = 437（`tests/ship/` 32 份）+ 104（主文件）。
- 两处要在拆分时一并处理的形态：**导入别名**（`stallReadout as stallReadoutLines`）按需 import 会漏，需手工补；**删空的 import 块**会留下 `import {} from …` / `import type {} from …`，要同批清掉（`no-empty-named-blocks`）。
- `PR 正文 diffstat`（819 行）与 `main()`（2304 行）仍留主文件：前者三次切分都出现「段间重复 8 条」，后者未动；下一轮用「vitest 用例名去重 + AST 节点区间」处理。
