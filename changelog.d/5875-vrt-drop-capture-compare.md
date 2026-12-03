## Removed

`scripts/devtools/vrt.mjs` 删除 `--capture` / `--compare`（原 #5856 实施）与基线目录设想：

- 那半条链路不闭合 —— `--capture` 只落 PNG、从不写 `.hashes.json`，而 `--compare` 只读
  `.hashes.json`，两者之间缺一环，留着是「看起来能用、其实走不到终点」的假入口；
- 基线本身不接（12 张实测 42.9 KB，体积不是问题；代价在二进制 diff 不可评审、`--update`
  纪律、基线只能由 runner 生成）；
- 现只保留 `--stability` 一个动作：回答「这台 runner 上两轮截图稳不稳」，这是接 VRT 的前置
  条件，与是否接基线无关。

`docs/audits/2026-12-03-visual-regression-evaluation.md` 同步：首期建议范围标为作废设想，
「仍未接的」改成明确「决定不做」并写清三处代价。
