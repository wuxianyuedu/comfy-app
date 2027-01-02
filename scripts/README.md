# scripts/ 目录导航

> 本目录是**全部工程脚本的唯一落点**。曾经 360+ 份文件平铺在顶层；现在按「家族」归入
> 域子目录，**顶层只放单件入口**（每份是一个 pnpm 动词、一个钩子步骤或一个被壳 / CI
> 直接调用的入口）。
> 改本目录前先读 [AGENTS.md](../AGENTS.md) 的「强制先读规范文档的改动范围」表——
> 启动链路 / 壳 / 产物这几条路的判据都住在这里。
>
> **本页写的是导航，不是份数账**：目录 / 顶层入口 / 隐藏台账是否被这份导航点到名，
> 由 `pnpm doc:check`（`scripts/gates/check-doc-layout-and-links.cjs` 的导航覆盖判据）
> 逐条核对——新增或迁移一份脚本 / 一个子目录时漏登记会当场判红，不必靠人记得回来改。

## 域子目录（一族一个目录，按前缀归家）

| 目录                | 收谁                                                                                                        | 一句话职责                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gates/`            | `check-*`、`gate-*`、`quality-gate*`、`premerge-*`、`shell-gate*` 与各门禁台账 `.json`                      | 质量门禁判据与其对账台账：pre-commit / pre-push / CI 里每一条 `run "标签"` 的执行者；`scan/` 收共用模块图读取器与 Node-only 扫描，`coverage/` 收分层覆盖率门槛          |
| `ci/`               | `ci-*`                                                                                                      | CI 流水线机制：派发 / 镜像 / GA 回调 / 装依赖 / 逐格判决与读数 / 每日档失败立案                                                                                         |
| `ship/`             | `ship.mjs` + `ship-*`                                                                                       | `pnpm ship` 交单流程：分支 → 提交 → PR → CI → 合并，模块分工见 [ship.mjs 文件头](ship/ship.mjs)                                                                         |
| `affected-tests/`   | `affected-*`、`run-tests.*`、`full-suite-run*`、`fixed-structural-tests.mjs`、`test-*`、`vitest-*`          | 受影响用例判定链 + 测试执行与记账：改动面 → import 图 → 用例清单 → 派发 / 重试 / 覆盖率 / 维护预算                                                                      |
| `devtools/`         | `deps-*`、`env-*`、`screen-render-*`、`screenshot*`、`storybook*`、`worktree-*`、`scripts-inventory.mjs` 等 | 开发者工具：截图 / trace / storybook / 环境引导 / 依赖守卫 / 多检出实例 / 脚本入口盘点——人直接敲的那一层                                                                |
| `docs/`             | 文档事实提取件（`doc-facts*`）与各 `doc:*` 工具、`changelog-entry.mjs`、`merge-changelog-fragments.mjs`     | 文档与 changelog 工具：`doc:check` 的事实提取（`doc:facts`）/ `doc:toc` / `doc:render` / `doc:stale-scan` / 改动范围表渲染 / changelog 碎片与并入 / `.qoderignore` 写出 |
| `build/`            | 打包与产物脚本、`build-executor-host.mjs`、`release-version.mjs`、`shell-input-stamp.mjs`                   | portable 包 / 桌包发布 / 执行器宿主构建 / 产物新鲜度 / 目标目录清理 / 第三方声明与更新清单                                                                              |
| `platform/`         | `agent-*`、`cnb-fields.mjs`、`dev-handle.mjs`、`session-report.mjs` 等                                      | CNB 平台协作：agent 索引与成片 / 开发汇报 / 单子身份 / 空提交 / 开发句柄                                                                                                |
| `ui-primitives/`    | `ui-primitives-*`                                                                                           | UI 基元复用棘轮的规则库与引擎（执行者是 `gates/check-ui-primitives.cjs`）                                                                                               |
| `db/`               | `db-*`、`heal-db.cjs`、`app-data-backup.mjs`、`backup-*`、`cas-gc.mjs`、`backfill-*.ts`                     | 数据库运维：建表 / 迁移 / 备份恢复 / 自愈（`pnpm db:*` 与启动链路的 schema 同步）                                                                                       |
| `tw4/`              | `tw4-*`                                                                                                     | Tailwind v4 规范扫描与 codemod                                                                                                                                          |
| `dev-drive/`        | `dev-drive-*`                                                                                               | 开发盘（ReFS / Dev Drive）探测与调优（`pnpm dev:drive`）                                                                                                                |
| `freshness/`        | `freshness-*` 与三份新鲜度账 `.json`                                                                        | 新鲜度账（e2e / 全量单测 / 产物三档自证）的账本与同步                                                                                                                   |
| `reformat/`         | `reformat-*`                                                                                                | 格式化提交与行为改动分离的扫描核心（执行者是 `gates/check-reformat-only.cjs`）                                                                                          |
| `e2e/`              | `e2e-*`、`summarize-playwright-failures.mjs`                                                                | Playwright 编排入口与 schema 预检（`pnpm test:e2e`）                                                                                                                    |
| `base-check/`       | 判决链拆件 + `merged-side-loss-*`                                                                           | `gates/base-check.mjs`（CI 红了先归因给谁）的模块与「合并另一侧损失」判定                                                                                               |
| `launcher-core/`    | 启动编排的平台机制层（端口 / 进程组 / 日志 / 就绪等待 / 壳交接）                                            | 启动编排的机制与判据落点（§3.1–3.3）；`node-engines.mjs` 等平台件住这里                                                                                                 |
| `renderer/`         | `renderer/blender/` 的 `driver.py`、`engine/`、`assets/`、`addons/` 与 `smoke-*.ts`                         | 成片渲染的 Blender 驱动、引擎与冒烟；载荷由 `build-desktop.mjs` 打包进产物                                                                                              |
| `lib/`              | `cli` / `git` / `proc`（`proc/` 收实现）/ `gate` / `fs` / `json` / `platform` / `retry` / `repo-context` 等 | 跨脚本共享库件：公共运行时（见下节「公共运行时」）、仓库快照、oxlint 规则集拆件——多个域共用的纯 Node 模块                                                               |
| `lockfile/`         | lockfile 守卫拆件                                                                                           | `deps:guard` 的 diff / 缓存 / 展示                                                                                                                                      |
| `storybook-checks/` | storybook 判据拆件                                                                                          | `devtools/storybook-check.mjs` 的规则拆件                                                                                                                               |
| `agent-hooks/`      | `sleep-guard.mjs`、`run-log.mjs`                                                                            | 编码代理的宿主钩子：`sleep-guard` 拦 ≥60s 的 sleep；`run-log` 是 PostToolUse 采集器（记工具调用，恒退 0）；由代理宿主加载，仓内无调用者                                 |
| `agent-runs/`       | `dev-report.mjs`、`agent-run-*.mjs`、`record-commit.mjs`                                                    | AI 开发过程日志（本机 append-only JSONL + summary）与聚合报告入口 `pnpm dev:report`：脱敏 / 截断 / 保留期清理 / Top 摩擦点                                              |
| `doctor/`           | `doctor.mjs` + `doctor-*` 拆件                                                                              | 环境体检的取数与三态归一（`pnpm doctor:env`）：只转调既有入口，不做第二套判定                                                                                           |
| `dev-next/`         | `dev-next.mjs`                                                                                              | 「接下来开发什么」的只读聚合读数（`pnpm dev:next`）                                                                                                                     |
| `work-status/`      | `work-status.mjs` + `work-status-core.mjs`                                                                  | 开发状态的一张屏只读总览（`pnpm work:status`）：领取中的单 / 开放工单 / PR 状态 / 本检出实例                                                                            |

## 顶层单件入口（不在任何一族里的「命令」）

**这里是导航不是清单承诺**：在盘事实以 `git ls-files scripts` 为准，且每个顶层入口都必须
在本节被点到名（`pnpm doc:check` 核对）。

- **启动与壳**（路径被 Rust 壳运行期引用，**不可移动**——见规范 §1.5 / §7.6）：
  `dev-launcher.mjs`（全平台唯一编排）、`dev-launcher.ps1`（Windows 转交入口）、
  `dev-launcher-session.mjs`（启动会话锚点）、`dev-launcher-facade.mjs`（编排器的状态与门面，
  `dev-launcher.mjs` 相对 import）、`standalone-runtime.mjs`（壳 sidecar 入口）、
  `standalone-private-inputs.mjs`、`start.mjs`、`dev.mjs`、`app-port.mjs`、`app-port.ps1`、
  `app_port.py`、`app-service-exit.mjs`、`reap-process.mjs`（非 TS 宿主的整树回收 CLI）、
  `entry-common.ps1`、`install-git-hooks.mjs`（postinstall 唯一入口）。
- **构建与产物契约**：`build-desktop.mjs`（`tauri.conf.json` 的 beforeBuildCommand）、
  `executor-host.mjs`、`sidecar-name.mjs`、`parse_custom_nodes.py`（`src/app/api/custom-nodes`
  运行期派发的生成器）。
- **其它工具件**：`next-types-clean.mjs`（清掉陈旧的 Next 类型生成物，`pnpm typecheck` /
  `pnpm deps:sync` 的前置）、`screenshot-view-routes.mjs`（「参数是侧栏 view 名还是应用内路由」
  的唯一出处，被 `devtools/screenshot.mjs` 与用例 import）。

## 隐藏台账（`.` 开头，门禁的对账对象，别手改——各判据自己写 / 校验）

- **`gates/`**：`.gate-thresholds.json`（承重数值账）· `.gate-executor-ledger.json`（执行者台账）·
  `.gate-selftest-inventory.json`（判据自测覆盖清单：未引用脚本的状态与理由）·
  `.on-demand-duties.json`（按需档索引）· `.scripts-typecheck-baseline.json`（脚本档 tsc 棘轮）·
  `.tsc-diagnostic-executors.json` · `.declaration-readers.json` · `.annotate-consumers.json` ·
  `.test-todo-consumers.json` · `.task-meta-consumers.json` · `.barrel-heavy-deps.json` ·
  `.bundle-budget-baseline.json` · `.a11y-axe-known.json` · `.a11y-rule-ledger.json` ·
  `.form-field-wiring-baseline.json` · `.ui-primitives-baseline.json` · `.ui-primitive-registry.json` ·
  `.void-floats-baseline.json` · `.dependency-audit-baseline.json` · `.storybook-coverage-baseline.json` ·
  `.design-slop-baseline.json` · `.idempotency-baseline.json` · `.motion-contract.json` ·
  `.production-reachability-registry.json` · `.review-only-clauses.json` · `.rust-coverage-baseline.json` ·
  `.ts-nocheck-baseline.json` · `.visual-rhythm.json` · `.write-rate-limit-exempt.json` ·
  `.scripts-runtime-ratchet-baseline.json`（公共运行时迁移棘轮：三条形态的命中份数与逐形态名单） ·
  `.coverage-thresholds-signed.json`（覆盖率门槛下降的签字账）。
- **`affected-tests/`**：`.test-file-timing.json`（用例耗时账）；`.affected-fanout-hotspots.json`（受影响面「扇出热点」登记表，双向对账由 `tests/affected-fanout-budget.test.ts` 判）；`retired-baselines.json`（已退役基线名录，非点开头）。
- **`freshness/`**：`.artifact-freshness.json` · `.e2e-freshness.json` · `.full-suite-freshness.json`。
- **`devtools/`**：`.scripts-inventory-baseline.json`（规模趋势快照与独立工具登记；规模只作趋势读数，不按上限判红）· `.vrt-stories.json`。
- `pnpm scripts:inventory --check` 会给出相对 `origin/master`（可用 `COMFY_INVENTORY_BASE` 指定比较 ref）的本次 diff 贡献（新增 / 修改 / 删除份数与行数、gates 新增份数）。规模数（文件 / 行 / gates / package scripts）只打趋势读数、不判红；独立工具需在 `independent` 里登记 `kind` 与 `why`，有意新增 scripts 时按实测同批刷新基线里的 `trend` 快照。
- 另有一份**不在 `scripts/` 下**的消费方基线：仓库根 `e2e/.runtime-budget-baseline.json`
  （页面级运行时性能预算，消费方是 `e2e/runtime-budget.spec.ts`）。

## 迁移纪律（改目录前必读）

- **顶层 = 单件入口，子目录 = 一族**。新脚本先问「它属于哪一族」：有族归族，无族落顶层并
  在本 README 登记（§12.18 复用优先 / §12.5.3 子域纪律的 scripts 面同一条逻辑）。
- **壳运行期引用的路径不可移动**（上面启动与壳那组）：`shell_launch.rs` 按
  「检出里有没有 `scripts/dev-launcher.mjs`」判 prebuilt / standalone 形态，动了它 =
  所有已发行壳判错形态。`app-port.mjs` / `standalone-runtime.mjs` / `reap-process.mjs` 同理
  被 `src-tauri` 直接派生或引用。
- 搬目录连带五查（§12.5.3）：import 说明符 / 门禁白名单 / 测试夹具假路径 /
  `path.resolve(__dirname, …)` / 文档与规范里的路径引用——两次整目录迁移每一类都撞过实例；
  经验是**别名锚点**（`const HERE = import.meta.dirname` 之类）与**分参 join**
  （`path.join(root, "scripts", name)`）是机器扫描最容易漏的两类。
- 门禁的执行者登记在 `.githooks/pre-commit` 的 `run` 行（标签不变、路径跟着搬），
  台账由 `gates/check-gate-executors.cjs` 双向核对；`scripts/` 下了哪些文件、谁是判据谁是
  模块件，也在那份台账的 `notGates` 里逐条交代。
- **新目录 / 新顶层入口 / 新隐藏台账都要同批写进本页**：`pnpm doc:check` 会按磁盘现算
  这份导航的覆盖面，漏登记即红。

## 公共运行时（`lib/` 那 8 个模块）

**新写的脚本一律从这里取，不再自己拼 `spawnSync` / `process.stdout.write` / `process.argv`。**

| 模块               | 给什么                                                                                                                      | 什么时候用                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `lib/cli.mjs`      | `EXIT`（三态 0/1/2）· `scriptArgs()` · `hasFlag` · `getArgValue` · `positionalsAfterFlag` · `parseCliArgs` · `isMainModule` | 读命令行参数、判「是不是被直接执行」                                                    |
| `lib/gate.mjs`     | `gateResult` · `formatGateJson` · `emitGateResult` · `gateExitCode` · `writeStdout`                                         | 判据的统一输出协议：`{ ok, code, problems, details }`；`writeStdout` 管原样 stdout 文本 |
| `lib/proc.mjs`     | `runCommand` · `runGateStep` · `runPnpmSync` · `runSync`（转出 `launcher-core/shell.mjs` 的三态 / 超时 / 整树回收）         | 起子进程（别再直接 `spawnSync` / `execFileSync`）                                       |
| `lib/git.mjs`      | `repoRoot` / `findRepoRoot` · `runGit` · `gitText` · `resolveGitDir`                                                        | 找仓库根、读 git 输出                                                                   |
| `lib/fs.mjs`       | `toPosixPath` · `ensureDir` · `readTextFile` · `writeTextFile` · `pathExists`                                               | 读写文件与路径归一                                                                      |
| `lib/json.mjs`     | `safeJsonParse` · `readJsonFile` · `writeJsonFile`                                                                          | 读 JSON（坏 JSON 兜底）与落盘                                                           |
| `lib/platform.mjs` | `isWindows` / `pnpmInvocation` / `whichCommand` 等（转出）+ `isCiEnvironment` · `currentPlatform`                           | 平台 / CI 判断，不另造第二套                                                            |
| `lib/retry.mjs`    | `retrySync` · `retryAsync` · `sleepSync`                                                                                    | 按次数重试 / 退避（业务判据由调用方给 `shouldRetry`）                                   |

### 范例（一份判据脚本的最小骨架）

```js
#!/usr/bin/env node
import { EXIT, hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { emitGateResult, gateResult } from "../lib/gate.mjs";
import { repoRoot } from "../lib/git.mjs";
import { readTextFile } from "../lib/fs.mjs";

const ROOT = repoRoot(import.meta.dirname);

function main(argv) {
  const json = hasFlag(argv, "--json");
  const text = readTextFile(`${ROOT}/package.json`, "");
  const problems = text === "" ? ["读不到 package.json"] : [];
  return emitGateResult(gateResult({ code: problems.length > 0 ? EXIT.FAIL : EXIT.OK, problems }), {
    json,
  });
}

if (isMainModule(import.meta.url)) {
  process.exit(main(scriptArgs()));
}
```

### 四条约束（判据：`scripts/gates/check-scripts-runtime-ratchet.cjs`）

1. **新脚本不许再自建这三层**：直连 `child_process`（`spawnSync` / `execFileSync`）、裸
   `process.stdout.write`、自取 `process.argv.slice(2)`。命中即红，改走上面的表。
2. **存量只减不增**：三条形态的命中份数记在
   `scripts/gates/.scripts-runtime-ratchet-baseline.json`（棘轮，`--update` 只许收紧、拒涨）。
3. **按域分五批推进**：批次划分 / 风险 / 周节奏 / 验收口径是政策，住在
   `scripts/lib/runtime-migration-batches.mjs`（**不抄份数**）；份数与按域逐文件清单由
   `--write-plan` 现算生成到 `scripts/lib/runtime-migration-plan.md`（用例核它与现算一致）。
   迁移一批就重跑 `--update` 与 `--write-plan`。
4. **进度可复核**：`--report` 把「待迁移面 = 仍待迁（命中至少一条形态）+ 干净（一条都不占）」的互斥二分类，与
   「已 import 公共层（与两类可重叠，不可相加）」分开念，并给出三条形态的**较上批下降**
   （上一批 = 基线的 `previous`，只在真降了的那次 `--update` 才换）；`--json` 给同一份读数。

```bash
node scripts/gates/check-scripts-runtime-ratchet.cjs                # 判定档（钩子里跑这一档）
node scripts/gates/check-scripts-runtime-ratchet.cjs --report       # 进度 / 分批剩余 / 按域待迁移清单
node scripts/gates/check-scripts-runtime-ratchet.cjs --update       # 收紧基线（拒涨）
node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan   # 刷新清单（进度 + 分批 + 逐文件）
```

⚠️ 口径（三条形态的正则、哪些文件进面）只有一处出处：`scripts/lib/runtime-metrics.mjs`。
在这里补一句正则就等于两份尺子。
