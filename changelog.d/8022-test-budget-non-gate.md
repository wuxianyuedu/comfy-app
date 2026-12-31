## Fixed

- **测试维护预算文案与真实门禁口径对齐**（#8022）：测试文件不再宣称「>900 行硬闸阻断」——`scripts` 的 R5 硬上限明确排除测试文件，tests 只有 >500 行存量文件的改动收缩棘轮。`test-budget` 把 900 行改为超大存量观察线（`TEST_FILE_LARGE_LINES` / `overLarge` / `fileLargeLines`，只盘点不阻断），并明确存量 >900 行文件不设白名单豁免、按只减不增治理；`docs/guides/TESTING.md`、§11.31 与 19 章 §19.3 同步改正。
