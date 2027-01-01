## Fixed

- **「读不到版本时 node 不假装通过」这条用例从空转改成真判**（#8046）：它此前没有调用
  `nodeAllowed`、只重复测了一遍 `parseVersion` 且无 `expect`，用例名承诺的行为一个字没测。
- **node 那一格的判定收成一份纯函数 `nodeVerdict(node)`**：够用回 `null`，否则回一行问题 ——
  「没探到 node」（退出码非 0 / 输出里没有 `x.y.z`）与「版本不在 `engines.node` 范围内」分开念；
  读不到版本时不把 `null` 交给 `nodeAllowed`（它按 `v.major` 取字段会抛 `TypeError`）。
  自证本体只调它，不再自己写一遍 `if (!node.ok || !v)` 守卫。
- **判红那一行不再抄区间字面量**：`^22.22.2 || ^24.15.0 || >=26.0.0` 是声明收紧之前的旧串，
  改由 `enginesRangeText()` 从 `NODE_ENGINES` 现念，与 `package.json` 的 `engines.node` 同源。

## Changed

- **node 那一层拆进 `scripts/ci/ci-toolchain-node.mjs`**（区间 / 版本解析 / 判定）：自证本体
  从 525 行降到 460 行（不得增长的棘轮），边界与 `ci-toolchain-pnpm.mjs` 等几份相同 ——
  自证回答「这台机器够不够跑门禁链」，那份回答「这一格的 node 够不够用、不够用时念什么」。
  `ci-toolchain-selfcheck.mjs` 原样转出 `parseVersion` / `nodeAllowed`，既有导入路径不变；
  `ci-toolchain-node.mjs` 按同族口径登记进 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`。

## 测试

- `tests/ci-toolchain/python-engines-and-rust.test.ts` 补 2 条：读不到版本（`ok` 为假 / 输出
  读不出版本）判「node 不可用」；读得到版本时只答够不够用 —— 够用回 `null`，不够用那一行
  带实际版本与声明的下界（下界从 `package.json` 读，不写死）。
  `pnpm test:budget` 的「用例体无断言候选」从 1 条降到 0 条。
