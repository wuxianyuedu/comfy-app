## Fixed

- **scripts 入口盘点的规模超限会报出本次 diff 贡献**：`pnpm scripts:inventory --check`
  相对 `origin/master`（可用 `COMFY_INVENTORY_BASE` 指定比较 ref）统计 `scripts/` 的新增 /
  修改 / 删除份数、行数增删与净变化、gates 新增份数及新增文件列表；超基线时随红字打印
  当前实测值，提示按实测同批锁定 `scripts/devtools/.scripts-inventory-baseline.json` 的
  `max`，不再只是笼统报「涨过基线」；`--json` 同步给出 `diffContribution` 字段。
- **规模基线对齐合并后实测**：`scriptFiles` 790→789、`scriptLines` 295746→295720
  （`gateFiles` 222 与 `packageScripts` 164 不变），仍保持只降不增上限；本次新增的
  `scripts/devtools/scripts-inventory-diff.mjs` 是同批锁进基线的唯一新增脚本，
  并在 `scripts/gates/.gate-executor-ledger.json` 登记为模块件（`notGates`）。
- 用例 `tests/scripts-inventory.test.ts` 新增本次 diff 贡献的独立小仓覆盖（新增 / 修改 /
  删除 / gates 统计与格式化读数）；`scripts/README.md` 补充「盘点发现超限时同批刷新基线」
  的说明。
