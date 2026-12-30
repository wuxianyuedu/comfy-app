# CI 门禁与失败排查

> 本分篇承接 [13-提交与-code-review.md](13-提交与-code-review.md) 的 §13.5：只保留现行分层、操作步骤与判据口径；旧版按判据逐条展开的沿革、事故读数与实测记录已从规范正文剥离，需要追溯时查 git 历史。

## 现行分层

| 层                   | 位置                                | 管什么                                                                                     |
| -------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------ |
| 本地提交钩子         | `.githooks/pre-commit`              | 分支守卫 + D0 形态前置档；A/B/C/D 四组由 `COMFY_HEAVY_GATES=1` 决定执行                    |
| 本地 pre-push / 手动 | `pnpm check:premerge`               | 轻档默认在 pre-push；手动 `--full` 跑全套重档                                              |
| 平台 PR 流水线       | `.github/workflows/pr-gate.yml`     | 分支守卫、提交声明核对、类型检查、静态判据、受影响用例等                                   |
| 平台 CNB 流水线      | 仓库根 `.cnb.yml`                   | 自托管 `win` 节点上的平台读数、GA 回调结论回读、合并形态复核；镜像推送与派发在平台池流水线 |
| 平台 master 树级判据 | `.github/workflows/master-gate.yml` | `master` 每笔 push 的文档引用一致性与树级校验                                              |
| 每日档               | `.github/workflows/daily.yml`       | 每日全量单测、覆盖率、E2E 与工具链自证等重档                                               |

- 本地默认档只跑 D0；`COMFY_HEAVY_GATES=1 git commit …` 或 `pnpm check:all` 才跑重档。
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
3. 没有账本（`.tmp/timing/`）时耗时留空，不折成 0。
4. 维护热度只统计未并入的 changelog 碎片，老门禁天然偏低。

它按「维护热度低 + 自己重」排序，表内四栏取自 `.githooks/pre-commit` 注册行、最近 N 次提交的步骤耗时中位数、脚本行数与被用例点名行数、近 90 天提交数与碎片数。命令：

```bash
pnpm gates:roi                    # 全表
pnpm gates:roi --json             # 机器读
pnpm gates:roi --top 15           # 前 N 条
pnpm gates:roi --last 30          # 耗时看最近 30 次提交
pnpm exec vitest run tests/gate-roi.test.ts
```

它是读数器不是闸，登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`；退出码 `0` 打印读数、`2` 取不到门禁清单（无结论）。新增常驻门禁前先问能否写成行为用例、写清退出条件并同批登记注册表/阈值台账/执行者台账；过期门禁按各自退役口径删钩子行 + 撤注册 + 撤台账三处同批。
