## Fixed

- **scripts 盘点规模基线只降不增导致新增脚本即红（ISSUE 8023）**：`scripts/devtools/scripts-inventory.mjs` 及基线文件（schema v2）把规模数 `scriptFiles/scriptLines/gateFiles/packageScripts` 从只降不增硬闸降为趋势读数（超快照只打印升降、不判红），新增脚本/命令不再需要靠上调基线消红。硬判据保留并下沉到 `scripts-inventory-checks.mjs`：无引用/仅自身用例候选为 0、独立工具登记指向的文件存在且理由 > 6 字符（`--check` 与用例同源）。补 `tests/scripts-inventory-baseline.test.ts` 覆盖放宽（规模增长不判红）、收紧（无引用候选/登记残缺判红）与旧版 `max` 格式拒收；`tests/scripts-inventory.test.ts` 去掉「规模只降不增」断言。
