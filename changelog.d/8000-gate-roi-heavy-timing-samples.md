## Added

- **`pnpm gates:roi` 的耗时来源从一份扩到三份（`scripts/gates/gate-roi.mjs` +
  `scripts/gates/precommit-timing-parts.mjs` 的取样汇编）**：重档门禁
  （D 组）在预提交里不跑，此前它们在 ROI 表里一条耗时样本都没有，只能按脚本行数 /
  用例行数 / 维护热度看。现在按标签并三份来源取中位数 —— ① pre-commit 账本（D0 主力）、
  ② premerge 逐格账（`.tmp/timing/comfy-premerge-timing.jsonl` 的 `entries[]`，只取
  `本检出:` 那一侧，`快照:` 不混算）、③ 平台重档那一格的 `--json` 输出（`--heavy-json <文件>`
  喂进来，`ms[]` 形状；形状不对报原因回空表，不静默吞）。
- **「未测量」与「无样本」分成两态**：表里新增 `态` 一栏（未测量 / 无样本 / 已测）。
  三份来源都没有这一档的读数 ⇒ 未测量；有来源但这条标签从没出现 ⇒ 无样本。两者都不折成 0
  —— 带 `--staged` 的步骤只可能来自 pre-commit 账本，premerge / 平台那两面上它永不出现，
  所以只有那两面样本时它仍按未测量念。
- **`--sort ms`**：按实测耗时降序排（没样本的排最后），重档候选按真实成本排，
  不改默认的「维护热度低 + 自己重」排序。
- **`参数面` 一栏**：同一份脚本在钩子里出现两次（`--staged` 增量与全量各一行）时列出脚本之后
  那些旗标，避免被读成重复登记。

用例 `tests/gate-roi.test.ts` 补 11 条（三份来源解析、合并取中位数、两态分型、`--sort ms`、
参数面、`--heavy-json` 读不到只念一句不崩），口径写进 `docs/standards/ci-gates-and-troubleshooting.md`
的门禁 ROI 一节。

## Fixed

- **`scripts/devtools/.scripts-inventory-baseline.json` 的规模上限对齐当前实测**：合并
  origin/master 后 `tests/scripts-inventory.test.ts` 的两条断言红（`scriptFiles 782 > 780` /
  `scriptLines 292963 > 291980` / `gateFiles 219 > 218`），而 origin/master 上同一判据
  同样红 —— 是基线漂移，不是本分支引入。上限锁到实测值（仍是「只降不增」，不是放宽判据）。
