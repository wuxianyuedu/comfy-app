## Added

- **`pnpm ship` 阶段 0 新增「合并态复算」：一处登记、人人改同一行的那几份清单，在合出来的那棵树上过不过，本地就能量**（ISSUE #5560 / 立案现场 #5548）。并行两支各改 `scripts/gates/.ts-nocheck-baseline.json`，本地把 `origin/master` 并进源分支得到的那棵树判据退 0、台账逐字节相同，而平台合成的合并态红在「台账是旧的」—— 这类清单的每一格是「路径 ⇄ 分类 ⇄ 理由」的三元组，两边在文本上不冲突、在语义上互相撤销时 git 一声不响，于是「合出来的清单对不对」只有 CI 回答得了。现在推送前由 ship 造那棵树（`git merge-tree --write-tree <基线> HEAD`，只读：不建 worktree、不动工作区与暂存区、不写任何 ref），只把这一簇登记过的清单换成合并态的版本铺到一份临时快照上（基线树 + 合并态的清单，跑完即删），再用 `--root <快照>` 跑**既有判据**：红不红只看判据自己的退出码，ship 一次也不判。判据面登记在 `scripts/ship/ship-merge-state.mjs` 的 `MERGE_STATE_GATES`（今天两条：`@ts-nocheck` 台账、判据自身的数值 ⇄ 账），入表条件写在该常量上。
- **判据那一侧多了一个 `--root <dir>` 入口**：`scripts/gates/gate-root.cjs` 是那半句的唯一解析（不给就仍是本检出，钩子 / CI 逐字不变；缺值或下一位是旗标 ⇒ 退 2，拿拼错的旗标跑判据与「真的没违规」长得一样）。`check-ts-nocheck-ledger.cjs` / `check-gate-thresholds.cjs` 已经接上，并把自己的扫描面与账按它解析。
- 三种读数各走各的路：**红 ⇒ 落 1 停手**（提交钩子看不见、只有平台看得见的红；下一动作是 `git merge <基线>` 把合并态解出来再按判据原话修清单）；**不可测 ⇒ 落「没跑起来」家族**（老 git 没有 `--write-tree` / 基线取不到 / 与基线有冲突建不出树 / 快照装配失败 / 判据自己退 2），既不念成红也不念成绿。
- 支撑件：`runGateStep` / `makeRunner` 多了一个**二进制档**（`encoding: "buffer"` + 512MB 上限）—— `git archive` 的 tar 流按 utf8 解一次就再也回不去，而本仓整棵树实测 79MB，超出 `spawnSync` 缺省 1MB 上限时的形态是 `status: null`（看起来像「命令没跑成」，实为「输出太大」）。文本档的既有预算与读数一字未改。

## 验证方式

- `tests/ship-merge-state.test.ts`（9 条）：登记面不许漂（点名的判据都在盘上、都认 `--root`、读的清单都在 HEAD 里）、读数三形、`--root` 缺值退 2，以及**真仓库 + 真合并态**那一组 —— 真树全绿，再把合并态里的台账换成一版陈旧豁免，同一条判据必须红（这是「这一格真的在判那棵树」的唯一证据）。
- `tests/ship-preflight-merge-state.test.ts`（7 条）：阶段 0 的接线 —— 红落 1 停手并给出 `git merge` 出口、树造不出来/冲突 ⇒ 不可测不停手、快照目录用完即删、`--dry-run` 一条 `merge-tree` 都不发、取不到基线时这一格连对象都没有。
- `tests/ts-nocheck-ledger.test.ts` / `tests/check-gate-thresholds.test.ts` / `tests/ship-preflight-d0.test.ts` 全绿（前者新加的 `gate-root.cjs` 落进判据的 `SELF_FILES`，否则夹具跑会多出一份「清单外新增」）。
