# scripts 公共运行时迁移清单（进度 + 分批 + 按域逐文件）

> 这份文件由 `node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan` 生成，
> 判据 `check-scripts-runtime-ratchet.cjs` 的用例核它与现算读数一致 —— **别手改**。
> 每迁完一批就重跑 `--update` 与 `--write-plan`（两份读数必须是同一份事实）。
> 批次划分与验收口径是政策，住在 `scripts/lib/runtime-migration-batches.mjs`；
> 份数一律现算，别在政策里抄一份会过期的数。

待迁移面：`scripts/` 下 701 份 `.mjs` / `.cjs`（不含 `scripts/lib/**`）。

## 进度

- 待迁移面：**701 份** = 仍待迁（命中至少一条形态）**0 份** + 干净（一条都不占）**701 份**
- 其中已 import 公共层的脚本：**280 / 701 份**（与上一行的两类口径不同、可重叠，**不可相加**）
- 三条形态命中合计：**0 份次**（较上一批 −24）

- `spawnDirect`（直连 child_process（spawnSync / execFileSync））：剩余 **0 份** · 上一批 9 份 · 较上批 −9 → `lib/proc.mjs 的 runCommand / runGateStep`
- `stdoutWrite`（裸 process.stdout.write）：剩余 **0 份** · 上一批 10 份 · 较上批 −10 → `lib/gate.mjs 的 emitGateResult / formatGateJson / writeStdout`
- `argvSlice`（自取 process.argv.slice(2)）：剩余 **0 份** · 上一批 5 份 · 较上批 −5 → `lib/cli.mjs 的 scriptArgs / hasFlag / getArgValue / parseCliArgs`

「上一批」= 上一次 `--update` **收紧前**记的读数（基线的 `previous` 字段）；`--update` 是「一批做完」唯一的落账动作，`previous` 只在真降了的时候才换。

## 分批计划（5 批）

按域切（同一域共用一套调用约定与依赖），风险低的先做、判据本体与壳入口最后做。
每批的份数是现算的：迁完一批 → `--update` → 批次会自然缩到 0 份。

### B1 · 小域（1~3 份）（风险 低 · 目标第 1 周）

- 剩余：**0 份**
- 域：
- 为什么这一批：域小、调用面窄，改坏了代价最小；先用这批把批次流程跑通（迁 → --update → --write-plan）。

### B2 · 中件域（运维 / 产物 / 交付 / 文档）（风险 中 · 目标第 2 周）

- 剩余：**0 份**
- 域：
- 为什么这一批：都有人值守的运维与交付入口，改动能被各自的用例与 CI 当场兜住。

### B3 · 流水线与开发者工具（ci / devtools）（风险 中 · 目标第 3 周）

- 剩余：**0 份**
- 域：
- 为什么这一批：这两片是平台格与本地钩子的执行者，改错了会直接拦住别人的提交，所以放中段并单独一批。

### B4 · 判据本体（gates）（风险 高 · 目标第 4 周）

- 剩余：**0 份**
- 域：
- 为什么这一批：最大的一片，且是各条门禁的判决口；它们的输出协议（三态退出码 / `--json` 形状）被钩子与平台格读，改动要逐条对拍既有用例。

### B5 · 顶层单件与启动编排（<top> / launcher-core）（风险 高 · 目标第 5 周）

- 剩余：**0 份**
- 域：
- 为什么这一批：含壳运行期按路径引用的入口（dev-launcher / standalone-runtime / reap-process）与进程回收编排，路径与进程树语义都不能动；放最后，此时前四批已经给出可复制的做法。

## 验收口径（每批的「完成定义」）

一批**做完了**只认下面四条，少一条都不算：

1. 该批域的剩余份数归零（`--report` 里那一批的份数为 0），三条形态的命中份数都降下来；
2. 跑 `--update` 收紧基线（拒涨方向的唯一落账动作）+ `--write-plan` 刷新本清单；
3. 该批域里被改的脚本仍过各自的用例与门禁（`pnpm exec vitest run --no-file-parallelism` 点名跑）；
4. 收尾的 `changelog.d/<单号>-*.md` 写清「迁了哪些域、三条形态各降多少份」。

**净收益判据**（对应迁移账里 `after.totalLines` 高于 `before` 那一格）：

- 迁移允许**脚本侧行数上升**：公共层把三态退出码、`--json` 协议、整树回收收成一份实现，
  代价是调用方要写 import 与参数对象；净收益**不看总行数**，看 `duplicateHelpers` 那六格
  （`argv` / `repoRootLiteral` / `mainGuardLiteral` / `spawnSync` / 两份 `launcherShellImport`）
  是否持续下降 —— 那六格才是「同一段逻辑被抄了几遍」的计数。
- 判据在 `tests/scripts-lib-runtime.test.ts`：`totalLines` 只与现算比对（不做收敛判据），
  `duplicateHelpers` 逐格要求比迁移前下降。

## 三条形态的读数

- `spawnDirect` — 直连 child_process（spawnSync / execFileSync）：**0 份** → `lib/proc.mjs 的 runCommand / runGateStep`
- `stdoutWrite` — 裸 process.stdout.write：**0 份** → `lib/gate.mjs 的 emitGateResult / formatGateJson / writeStdout`
- `argvSlice` — 自取 process.argv.slice(2)：**0 份** → `lib/cli.mjs 的 scriptArgs / hasFlag / getArgValue / parseCliArgs`

## 按域待迁移份数


## 逐文件（按域）
