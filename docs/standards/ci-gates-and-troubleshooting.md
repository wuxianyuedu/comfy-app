# CI 门禁与失败排查

> 本分篇承接 [13-提交与-code-review.md](13-提交与-code-review.md) 的 §13.5：只保留现行分层、操作步骤与判据口径；旧版按判据逐条展开的沿革、事故读数与实测记录已从规范正文剥离，需要追溯时查 git 历史。

## 现行分层

| 层                   | 位置                                | 管什么                                                                                                                                                          |
| -------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 本地提交钩子         | `.githooks/pre-commit`              | 分支守卫 + D0 形态前置档；A/B/C/D 四组由 `COMFY_HEAVY_GATES=1` 决定执行                                                                                         |
| 本地 pre-push / 手动 | `pnpm check:premerge`               | 轻档默认在 pre-push；手动 `--full` 跑全套重档                                                                                                                   |
| 平台 PR 门禁         | `.github/workflows/pr-gate.yml`     | `static-gates` / `test-gates` / `heavy-gates` 三格判据 + `pr-failure-comment` 失败日志 relay                                                                    |
| 平台 CNB 流水线      | 仓库根 `.cnb.yml`                   | PR 档两条：`GitHub 镜像同步（平台池）`（推镜像并派发 GA）与 `质量门禁`（`GA 判决回读` 直接轮询 GA run 结论 + 失败立案）；push 档 `GitHub master 镜像（平台池）` |
| 平台 master 树级判据 | `.github/workflows/master-gate.yml` | `master` 每笔 push 的文档引用一致性与树级校验                                                                                                                   |
| 每日档               | `.github/workflows/daily.yml`       | 每日全量单测、覆盖率、E2E 与工具链自证等重档                                                                                                                    |

- 本地默认档只跑 D0；`COMFY_HEAVY_GATES=1 git commit …` 或 `pnpm check:all` 才跑重档。
- D0 总时长有预算（中位 ≤ 60s / 最高 ≤ 120s，最近 10 次带 D0 组的记录）：`node scripts/gates/precommit-timing.mjs --d0-budget`（0 在预算内 / 1 超预算 / 2 没读数），`--report` 与 `pnpm gates:roi` 同口径显示；最慢的七条步骤已移回 D 组，预算数字与钩子散文及 `.gate-thresholds.json` 同源。
- 降档时钩子逐组点名跳过的组，跳过不是通过；本地不要跑整档覆盖率、全量单测、E2E 或 `pnpm build`。
- 受影响用例在本地不跑（pre-commit / pre-push 均已撤），交给平台 PR 流水线；本地定性用点名文件的单文件 vitest。
- 本地 pre-push 只跑轻档（`COMFY_PREMERGE_LIGHT=1`），重档仍在平台 PR 与每日档；手动全套用 `pnpm check:premerge --full`。

## 门禁维护口径

- 每条判据必须有执行者：本地钩子的 `run "<标签>" <命令>` 行或平台流水线 job；删除调用方前先登记新执行者或明确退役。
- 判据只做三态：`0` 绿、`1` 事实红、`2` 没结论/前提不成立；`2` 不算绿，不得折成基线红。
- 判据挪走或降档必须写清「谁在跑」；代理不手敲 `check:premerge` 之外的替代流程，不 `--no-verify`。
- 不在本地用全量绿当凭证；重活在平台与每日档跑，读数从日志与产物取。

## 常用排障命令

```bash
node scripts/gates/precommit-timing.mjs --d0-budget  # D0 总时长预算：0 在预算内 / 1 超预算 / 2 没读数
node scripts/gates/base-check.mjs <钩子标签|脚本名>    # 先复算基线，区分 baseline-red / yours / inconclusive
node scripts/gates/base-check.mjs --merge-state <命令> # 合并态组合红
pnpm ship --diagnose [sn]                           # 取失败格与失败行
pnpm ship --brief [sn]                              # 判据级摘要
pnpm ship --status [PR号|分支名]                    # PR / CI / 关单 / 本地产物一屏
pnpm check:premerge --light                         # 手动本地轻档
pnpm check:premerge --full                          # 手动本地全套
```

- CI 红了先 `pnpm ship --diagnose` 取失败格和失败行，再看 `base-check` 五态归因；不要先怀疑自己改坏，也不要为假红放宽判据。
- 失败像环境问题（找不到模块、没收集到用例、工具链占位文件）时，先按 §13.6.3 / §13.6.4 复算与隔离复跑；单独一态 `inconclusive` / `load-flake` 不作为登记依据。
- 镜像身份由 `scripts/ci/ci-image-identity.mjs` 输出：`COMFYAPP_NODE_IMAGE` 与 `COMFYAPP_NODE_IMAGE_DIGEST` 只记录并指向补法，不判红。
- 平台流水线拼图与 CNB ⇄ GA 回路详见 [ci-ga-flow.md](../guides/ci-ga-flow.md)。

## 门禁 ROI 盘点（只读）

`pnpm gates:roi` 只输出候选表，不是判据、不决定该留该删。四条边界：

1. 在册 ≠ 出勤，出勤 ≠ 有收益；排序是候选，删前须逐条读代码确认。
2. 耗时是本机读数，跨机绝对值不可比。
3. 「未测量」与「无样本」是两个态，都不折成 0：前者是**没有任何来源**能给出这一档的读数，
   后者是**有来源但这条标签从没出现**（那一轮没跑它）。表里 `态` 那一栏照实念。
4. 维护热度只统计未并入的 changelog 碎片，老门禁天然偏低。

耗时样本有**三份来源**，按标签并成一份取中位数：

| 来源            | 覆盖哪档                                                   | 从哪来                                                                                                                                         |
| --------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| pre-commit 账本 | D0 每笔提交都有；重档只有 `COMFY_HEAVY_GATES=1` 那一跑才有 | `.tmp/timing/comfy-precommit-timing.jsonl` 的 `steps[]`                                                                                        |
| premerge 逐格账 | 重档在 `pnpm check:premerge` 里被判过就有                  | `.tmp/timing/comfy-premerge-timing.jsonl` 的 `entries[]`（只取 `本检出:` 那一侧）                                                              |
| 平台重档那一格  | 本机没跑过的重档步                                         | 默认读 `.tmp/timing/comfy-platform-heavy-timing.json`，缺缓存时自动拉取最近未过期 GA 产物落盘（`--no-auto-refresh` 可关）；也可 `--heavy-json` |

平台样本的自动链路：GA 的 `heavy-gates` job 用 `ci-heavy-gates.mjs --json-out` 写出读数，随诊断产物
`pr-gate-heavy-gates` 上传；`pnpm gates:roi` 默认在本地缓存缺失时自动调用
`refreshHeavyTiming()`（`pnpm gates:roi:refresh` 同一实现）通过 GitHub API 找最近一次未过期产物，
`gh run download` 取回校验后写入 `.tmp/timing/comfy-platform-heavy-timing.json`，再读回并合并三份来源。
自动刷新的过程日志写 stderr，`--json` 的 stdout 仍是一份纯 JSON；离线或要做确定性测试时可用
`--no-auto-refresh` 或环境变量 `COMFY_ROI_NO_AUTO_REFRESH=1` 关掉。自动刷新失败（缺令牌 / 没有可用产物 /
网络失败等）仍按缺样本处理：输出保留 `pnpm gates:roi:refresh` 提示并附失败原因，不把缺样本折成 0ms；
手工执行 `pnpm gates:roi:refresh` 仍可单独刷新缓存。

默认按「维护热度低 + 自己重」排序（`--sort review`），`--sort ms` 按实测耗时降序排（重档候选
按真实成本排，没样本的排最后）。同一份脚本在钩子里出现两次（`--staged` 增量 + 全量各一行）时，
表里的 `参数面` 一栏抄的是脚本之后那几个旗标 —— 它们判的是不同的面，不是重复登记。命令：

```bash
pnpm gates:roi                         # 全表（缺平台缓存时自动拉取样本）
pnpm gates:roi --json                  # 机器读（带 sources 三档在账份数）
pnpm gates:roi --top 15                # 前 N 条
pnpm gates:roi --last 30               # 耗时看最近 30 次跑
pnpm gates:roi --sort ms               # 按实测耗时降序
pnpm gates:roi --no-auto-refresh       # 缺缓存时不自动拉取（离线 / 确定性测试）
pnpm gates:roi --heavy-json h.json     # 指定平台重档那一格的样本
pnpm gates:roi:refresh                 # 手工拉取最新平台重档样本并落盘缓存
pnpm exec vitest run tests/gate-roi.test.ts
```

它是读数器不是闸，登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`；退出码 `0` 打印读数、`2` 取不到门禁清单（无结论）。新增常驻门禁前先问能否写成行为用例、写清退出条件并同批登记注册表/阈值台账/执行者台账；过期门禁按各自退役口径删钩子行 + 撤注册 + 撤台账三处同批。

## 双 TypeScript 编译器诊断差集（按需）

仓库并存两套编译器：主面 `@typescript/native`（`typescript@7.0.2`，`.bin/tsc`）与 `typescript` 别名（`@typescript/typescript6@6.0.2`，`.bin/tsc6`，供 oxlint 的 typescript 规则）。`node scripts/gates/dual-ts-parity.mjs` 用同一份 `tsconfig.json` 各跑一遍，比对 `(文件, 行, TS 码)` 的对称差集；首次对比发现另一套独有 12 处（11 处 `{}` 缺索引签名 + 1 处 JSDoc 裸露 `@/`），已按主面 TS7 口径修正清零。

```bash
node scripts/gates/dual-ts-parity.mjs                       # 默认 tsconfig.json
node scripts/gates/dual-ts-parity.mjs --config tsconfig.scripts.json
node scripts/gates/dual-ts-parity.mjs --json
```

退码：`0` 两套结论等价（差集为空）；`1` 差集非空（逐条点名仅主面/仅另一套）；`2` 没跑起来（不算绿）。它是按需读数、不进钩子：两套全量约 90s，只在改依赖版本、改 tsconfig 严格度项或动 `@ts-expect-error` 位置后复核；登记在 `.gate-executor-ledger.json` 的 `onDemand` 与 `.on-demand-duties.json` 的 `dual-ts-parity`（`fact.kind = on-demand-ledger`），入口 `pnpm check:dual-ts-parity`。

边界：不判断「代码有没有类型错误」（那是主面 `tsc --noEmit` 的职责），只判两套诊断差集；不比措辞，只按位置 + TS 码；差异定性以主面为准；别名包按 `bin` 唯一键解析，不按包名猜。
