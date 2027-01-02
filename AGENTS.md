# AGENTS.md — AI 协作强制规范

> 本文件会被编码代理（ZCode、CodeBuddy 等）在会话开始时自动加载。
> 它只留**最短操作约定与硬红线**：细则住在 `docs/standards/**`，定位入口是
> `pnpm gates:which`（按改动面答「该跑哪几条门禁 / 该读哪一节规范 / 该跑哪份用例」）
> 与 `pnpm doc:toc <章节> [关键词]`。**同一件事只维护一处正文**，本文件不复述细则。

## 开工前（三步）

1. `README.md` — 项目是什么、技术栈、目录结构、常用命令。
2. `docs/README.md` — 文档中心索引：主规范 + standards（01~19 章）+ 指南 + 产品需求，以及各自「谁来读」。
3. 本文件全文。

**改动面确定后**再跑一次 `pnpm gates:which`（按改动面答「该跑哪几条门禁 / 该读哪一节规范 / 该跑哪份用例」；
读数是「建议跑」，不是「已跑」；干净检出尚无改动时用 `pnpm gates:which --changed <计划路径…>` 按计划面先查，
空改动面退 2 = 没有结论）。

按改动面直接定位规范：`pnpm doc:toc 13 合并前` 打「标题 → 行号」目录并给出可照抄的读取区间
（默认读编辑态源 = 唯一权威；`--rendered` 才读本机 `docs/generated/**` 镜像）。
开工前另跑一次 `pnpm check:deps-freshness`（判据口径见 13 §13.5.13）。

## 日常闭环入口（机器可读优先）

- **取上下文**：`pnpm ai:brief --json`（= 门禁 / 用例 / 规范 / E2E 四问 + 下一步）；分项原语是 `pnpm gates:which --json`。
- **任务合同与过程账本**：`pnpm ai:task start "<目标>" --path <计划路径…> --json` 生成合同、推断风险并默认建隔离 worktree；设置 `COMFY_AI_TASK_ID=<taskId>` 后 `ai:brief` / `ai:verify` 自动追加事件；`pnpm ai:report --since 7d --json` 聚合读账，`pnpm report:session --run <taskId>` 产出任务汇报。
- **本地验证**：`pnpm verify:changed --json`（或归一信封 `pnpm ai:verify --json`）；只跑受影响用例用 `pnpm test:affected --json`。三者 `--json` 的 stdout 都只有一个 JSON 文档，日志在 stderr。
- **隔离 worktree**：`pnpm worktree:add <名>`；完成当次 `pnpm worktree:remove .worktrees/<名>`。
- **交付**：分支 → 提交 → push → PR → 等 CI → 合并走 `pnpm ship`（硬规则 28）。
- **跨平台问答**：`pnpm dev:query <子命令>`（`type-errors` / `find` / `scripts` / `clean-next-types`，见 `docs/guides/DEV-QUERIES.md`）。

## 硬规则（违反 = 提交被拒或必须回滚）

1. **包管理只用 pnpm**（`pnpm exec …`）：禁止 npx / npm run。判据 `pnpm doc:check` 判台账文档与
   本文件里的 npm 可执行形态；命令口径见 13 §13.5.10。
2. **工具链钉死项不可随意改**（改前读 launch-and-build §6 并在提交说明写理由）：
   `pnpm-workspace.yaml` 的 `minimumReleaseAge: 0` / `allowBuilds` / `verifyDepsBeforeRun: false`、
   `next.config.js` 的 `experimental.useTypeScriptCli`；回归判据 `tests/turbopack-tracing-excludes.test.ts`。
3. **进程清理必须杀整棵树**，平台判据只收两处：`src/lib/process/kill-process-tree.ts` 的
   `killProcessTree()`、非 TS 宿主走 `scripts/reap-process.mjs`；Rust 壳只用 `tauri-plugin-shell` 的
   `CommandChild`，成文例外只有「回收补刀 / 保活拉起」两类（launch-and-build §3.5）。
   回归判据 `tests/cross-platform-launcher.test.ts`。
4. **失败路径必须有日志 + 用户可见出口**；日志按 launch-and-build §4 落 `log/`，不新增固定名日志文件
   （残留进程句柄会锁死它，用按次命名 + 轮转）。
5. **改了 `src-tauri/**`（含 `tauri.conf.json`、`splash-assets/**`）必须重编壳**：
   `cd src-tauri && cargo build --release --features custom-protocol`（feature 不能省，否则启动页被导航到
   devUrl、冷启动必现错误页）。`scripts/gates/shell-gate.mjs` 拦「没重编就提交」，同一触发面跑
   `cargo test` / `cargo fmt --check` / `cargo clippy -- -D warnings`（触发面与 mtime 边界见
   [11 §11.10.4](docs/standards/testing-shell-and-local-gates.md#11104-壳冒烟质量门禁)）。
6. **不在 `master` 上直接提交**，一切走分支 + PR：本地组 0 是 `scripts/gates/check-branch-guard.cjs`
   （判据是 HEAD 父提交数），平台侧 `.cnb.yml` 调它的 `--pr-check` / `--merge-commit` 形态。
   误提交到本地 `master`：`git branch feat/<描述>` → `git reset --hard origin/master` →
   `git checkout feat/<描述>`。三种拓扑与 pre-push 复算（`pnpm check:premerge --light`，降档会被逐组点名）见 13 §13.6.1。
7. **提交必须过 `.githooks/pre-commit`**：默认档只跑形态档（组 0 + D0，含 `pnpm doc:check`），
   tsc / lint / 其余静态判据在平台。
   本地不跑整档当凭证（覆盖率 / 全量 E2E / 生产构建），只跑
   `pnpm exec vitest run --no-file-parallelism <点名文件…>` 定性；PR 上在场哪几格以 `.cnb.yml` 的
   `COMFYAPP_CI_GATES` 为准（本文不抄格名）。判红读 `pnpm ship --diagnose` / `--gh-logs`，禁 `--no-verify`。
   钩子的注册表语义与档位开关见 13 §13.5.25。
8. **新增带 postinstall 构建脚本的依赖**要同批更新 `pnpm-workspace.yaml` 的 `allowBuilds`
   （`true` 批准 / `false` 显式拒绝都算回答过）；判据 `scripts/gates/check-allow-builds.cjs`，口径 13 §13.5.15。
9. **dev server 运行期间不要 `pnpm install`**（运行时原生件被活进程锁会 EPERM 连锁失败）；判据是
   `scripts/launcher-core/port-reap.mjs` 的 `runningAppInstances()`，不经编排器装之前先 `pnpm deps:guard`。
10. **视图层不得新增 IO**（`src/components/**`、`src/app/**` 除 `api/`）：逻辑进 `<feature>/hooks/`，
    网络层进 `src/lib/<domain>-client.ts`；硬闸 `scripts/gates/check-ui-logic-separation.cjs`（17 章）。
11. **`src/lib` 域化**：根目录只放顶层单例，模块进子域；新增子域同批登记
    `scripts/gates/check-file-structure.cjs` 的 `DOMAINS` / `DOMAIN_EXEMPT`（R14）并在 `vitest.config.ts`
    的 `thresholds` 按实测设门槛；迁移目录连带五查见 12 §12.5.3 与 18 §18.12。
12. **禁用 `.bat` / `.cmd` / `.vbs`，Windows 入口一律 `.ps1`**；编排只写 Node（`.mjs`），
    `scripts/dev-launcher.ps1` 只是入口、不得长出 Windows 专属编排；入口放 `tools/<分类>/` 不放仓库根。
    跨平台动作 = `.mjs` 逻辑 + `package.json` 脚本 + launch-and-build §9.5 对照表，由
    `scripts/gates/check-ps1-consistency.mjs` 核；含中文的 `.ps1` 必须 UTF-8 with BOM。
13. **注释里禁止「历史流水」**（日期 / 改动编号 / 批次号）——那些归 `git log`；
    `scripts/gates/check-file-structure.cjs` 的 R10 拦，口径 12 §12.4.2。
14. **变更日志只写 `changelog.d/` 碎片**，不直接改 `CHANGELOG.md`（`changelog.d/<issue号>-<slug>.md`，
    首行 `## Added` / `## Fixed` 等段落）；改缺陷动手前先立案（13 §13.10.5 / §13.10.9）；
    提单 / 领取 / 释放 / 关单的命令形状只在 `scripts/ship/ship.mjs` 文件头与
    `.qoder/skills/ship/SKILL.md`。
15. **改动任何文件前完成前置阅读**：`README.md` / `docs/README.md` / 本文件全文，加上改动面命中的
    规范章节（`pnpm gates:which` 会列出）；在实施说明里注明遵循了哪些条目。
16. **构建期模块图上的模块**：模块级副作用先判就绪（`src/lib/db-schema-ready.ts` 的 `isSchemaReady()`），
    源码保持纯 ASCII（多字节字符会让 `next-code-frame` 的字节切串 panic 打死整次构建）。
    回归判据 `tests/reaper-side-effect.test.ts`；排障见 launch-and-build §5。
17. **分发产物不得携带开发机私有输入，敏感值不得明文落日志**：构建会把仓库根 `.env` 与 `db.sqlite`
    复制进产物 ⇒ 防线在产物层 —— `scripts/standalone-private-inputs.mjs`（减法，不穿符号链接）+
    `scripts/gates/check-standalone-contents.cjs`（真数产物，两层顶层默认拒绝，新增一项须同改两处）。
    **别在配置层修**（`outputFileTracingExcludes` 在这条链不做减法）。日志侧 ERROR 镜像不受 pino
    `redact` 保护；被跟踪的文字也在扫描面（`scripts/gates/check-tracked-secrets.cjs --staged`，
    只报位置与形状、不回显内容）。机制见 launch-and-build §7.3。
18. **standalone 产物必须含 Next 自带运行时脚本**（缺件的表现是「页面正常、接口全 500」）：
    判据只有数产物那两处（`tests/standalone-runtime-completeness.test.ts` +
    `scripts/gates/check-standalone-contents.cjs`），不是 `outputFileTracingIncludes` 这个配置键；
    产物数两层（`.next/standalone` 与装配后的 static 目录）。见 launch-and-build §7.4。
19. **源码禁止内嵌控制字符**（NUL 等），哨兵用可打印形式，要 NUL 写 `"\u0000"`；
    `scripts/gates/check-file-structure.cjs` 的 R12 拦，口径 12 §12.11。
20. **禁止跨文件复制实现**：逐行重合 ≥75% 且两边 ≥60 行即孪生（`scripts/gates/check-code-duplication.cjs`
    硬闸）；修法是抽共享模块让两边只留差异。本机默认地址 / 回环只在 `src/lib/endpoints.ts` 定义一次，
    回环写 `127.0.0.1` 不写 `localhost`（12 §12.12 / §12.14）。
21. **函数长度 300 行（Rust 120 行）即阻断**：`scripts/gates/check-function-length.cjs` 与
    `scripts/gates/check-rust-function-length.cjs`；新代码目标值 200 行、存量只减不增（12 §12.13）。
22. **`src/lib` 是门禁的一等公民**：lib 不得 import 视图层（`boundaries`）；Node-only 三选一 ——
    `import "server-only"` / `.server.ts` / 纯 Node 宿主两者都不加（18 §18.4）；R5 文件 900 行硬闸由
    `scripts/gates/check-file-structure.cjs` 判，基础设施层同口径 `check-infra-file-size.cjs`（18 章）。
23. **注释语言一律中文**，唯一例外是被 `next-code-frame` 渲染到的构建期模块（纯 ASCII + 英文注释，
    白名单登记在 `docs/reference-facts.md` 的 `comment.language.asciiOnly` 一行）；判据
    `scripts/gates/check-comment-language.cjs`，口径 12 §12.4.6。
24. **复用优先**：动手前向外看一眼（有更优方案先立单评估）→ 再查仓库内有无等价实现 → 确属跨模块通用
    才补地基（≥2 个调用点）。事后兜底是 `scripts/gates/check-code-duplication.cjs` 与
    `scripts/gates/check-dead-exports.cjs`；查过的面写进单子的「复用检索」一行（12 §12.18）。
25. **开工前跑 `pnpm check:deps-freshness`**（零网络；红了 `git pull` → `pnpm install` → 重跑；
    远端引用陈旧只打 `[未校验]` 不阻断）。口径 13 §13.5.13。
26. **「环境里跑不到门禁」不是结论 —— 先 `pnpm install`**（依赖全部来自公开 registry，冷装数分钟；
    前置判断 `pnpm check:toolchain`）。不许以「没有 node_modules / 是沙箱」跳过校验，也不许把它写进
    提交信息充当「已校验」（13 §13.6.3）。
27. **能做成工具的就做成工具**：同一串手工命令敲到第二次就收成入口；登记面是
    `scripts/gates/quality-gate.mjs` 的 `GATES` 与 `scripts/gates/.on-demand-duties.json`，
    由 `scripts/gates/check-gate-executors.cjs` 双向核对（12 §12.20）。
28. **「分支 → 提交 → push → PR → 等 CI → 绿了合并」走 `pnpm ship`**，不在外面手敲命令串。
    四条红线：显式动作不许推断（`--merge` / `--close-issue` / `--clean-branch` / `--reap` 要点名）、
    终态只认 build 的 `data.status` 与 PR 的 `is_merged`、不另立判定也不藏绕过（不 `git add -A`、
    不 `--no-verify`、不 `--force`）、PR 跑绿才合并。用法全表只有一份出处：
    `scripts/ship/ship.mjs` 文件头与 `.qoder/skills/ship/SKILL.md`。
29. **发现任何问题当场建单**（`pnpm ship --new-issue`，标题与正文是人给的判断），动手前先有自己的单；
    一条诉求一张单；全托管收尾总结里的发现当场立案、不写成询问（13 §13.10.9）。
30. **功能 worktree 落 `.worktrees/<名>`**，不许 `.git/` 下；完成当次清理
    （`pnpm worktree:remove .worktrees/<名>` → `git worktree prune`，先摘 worktree 再删分支）；
    worktree 里不放指向主检出的 node_modules 链接（13 §13.6.2）。
31. **UI 改动改完要截图并回帖到诉求单**（`pnpm screenshot [路由]` 落 `log/screenshots/`）；
    「已修复」要附落地证明（PR 号 / 合并 sha）；改完一屏跑 `pnpm design:audit --screen` 复核候选
    （候选不是判决）。口径 13 §13.12 与 03 章 §3.16.4。
32. **等待要确定性**：能立即执行就立即执行，不许在命令之间插无意义 sleep；要等异步终态用
    `pnpm ship:wait`，要读当前事实用 `pnpm ship --result`（按字段判读，不按输出行号截取）。
33. **众视图共用的提示级组件不持有 IO**（徽标 / 图标 / 小标签不自取数），结论由持有 IO 的那一层经
    prop 往下传；硬闸 `scripts/gates/check-passive-view-io.cjs`（17 §17.3.1）。
34. **仓库内容不留 tracker 引用**：`src/` `scripts/` `tests/` `docs/` 的注释、正文、判红消息里不许出现
    「`#` 紧跟数字」的单号 —— 结论、取舍、修法都属于内容，就地写清；历史面（`changelog.d/**` 与
    `CHANGELOG-archive.md`）不抹。执行者 `scripts/gates/check-issue-refs.mjs`（13 §13.13）。
35. **代码按 19 章的两把尺写**：新函数 ≤ 200 行、新文件 ≤ 500 行；存量只减不增；豁免逐条给理由
    （不少于 12 个字）并在提交说明里写清；`catch` 只许三选一（抛出 / 留下原因 / 登记在册的有意忽略）。
    数字 ⇄ 执行者 ⇄ 状态的唯一出处是该章 §19.3（`docs/standards/19-代码质量最严规范.md`）。
36. **提 PR 后构建判红先跑 `pnpm ship --gh-logs pr:<号> --brief`**；看不清失败文件与错误就直接定位并改掉
    （当前分支能续写就补提交），不许停在模糊读数上等人确认（13 §13.10.18）。

## 强制先读规范文档的改动范围

下面这张表是 `scripts/docs/doc-reading-map.mjs` 的**渲染产物**（`pnpm doc:reading-table`
刷新、用例逐字比对）—— 别手改；要加一行就改数据文件。`pnpm gates:which` 按改动面匹配它。

<!-- BEGIN:doc-reading-table -->

| 范围                         | 路径 / 触发条件                                                                                                     | 规范章节                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 启动链路                     | `scripts/dev-launcher.mjs`、`scripts/dev-launcher.ps1`、`scripts/launcher-core/**`、`src-tauri/src/shell_launch.rs` | `docs/standards/launch-and-build.md` §1–§3（编排 §3.3 / 入口 §3.2）                           |
| Windows 双击入口             | `tools/**`、`scripts/entry-common.ps1`                                                                              | `docs/standards/launch-and-build.md` §8                                                       |
| Tauri 壳                     | `src-tauri/**`                                                                                                      | `docs/standards/launch-and-build.md` §2、§7                                                   |
| ComfyUI 生命周期             | `src/lib/comfyui/**`                                                                                                | `docs/standards/launch-and-build.md` §3、§5                                                   |
| 工坊管线                     | `src/components/workshop/**`、`src/lib/workshop/**`                                                                 | `docs/standards/launch-and-build.md` §5                                                       |
| UI/逻辑分离                  | （按动作）视图层新增 fetch / vanillaApi / tRPC hook 时                                                              | `docs/standards/17-UI与逻辑分离.md` §17                                                       |
| lib 层边界与门禁             | `src/lib/**`                                                                                                        | `docs/standards/18-lib层规范.md` §18                                                          |
| lib 子域归属                 | `src/lib/**`                                                                                                        | `docs/standards/12-代码组织与文件结构.md` §12.5.3 + §18.12                                    |
| 跨平台动作                   | `package.json`、`tools/**`、`scripts/*.ps1`、`scripts/*.mjs`                                                        | `docs/standards/launch-and-build.md` §9.5                                                     |
| 跨平台行为 / 端口与文档      | `src/lib/process/kill-process-tree.ts`、`src/lib/comfyui/launch-path.ts`、`scripts/app-port.mjs`、`src-tauri/**`    | `docs/standards/launch-and-build.md` §1.1、§3.1、§3.3、§9                                     |
| 构建与打包                   | `scripts/build-desktop.mjs`、`tools/**`                                                                             | `docs/standards/launch-and-build.md` §7、§8                                                   |
| 复用/去重与常量收口          | （按动作）抽共享模块、加改默认地址与端口、写新的质量门禁、同一串手工命令敲到第二次时                                | `docs/standards/code-org-duplication-and-dead-code.md` §12.12、§12.13、§12.14、§12.18、§12.20 |
| 代码质量                     | （按动作）新写源码 / 脚本 / 测试文件或函数、新增豁免（禁用指令 / @ts-nocheck / .skip / 台账条目）、写 catch 时      | `docs/standards/19-代码质量最严规范.md` §19                                                   |
| 提交 / PR / 合并这条流程本身 | `scripts/ship*.mjs`、`.cnb.yml`、`.qoder/skills/ship/SKILL.md`                                                      | `docs/standards/13-提交与-code-review.md` §13.6、§13.5.25、§13.10、§13.6.5                    |
| E2E 判据与执行链路           | `e2e/**`、`playwright.config.ts`、`src/lib/comfyui/**`、`scripts/build*`、`next.config.js`                          | `docs/standards/11-测试与可观测性.md` §11.3.1、§13.6                                          |

<!-- END:doc-reading-table -->

## lint 判据：oxlint 唯一判决

`pnpm run lint`（= `lint:oxlint`，`oxlint --type-aware --deny-warnings`）是唯一判决口，
判决配置是 `oxlint.parity.config.mjs`（IDE 面 `oxlint.config.ts` 与它同源）：**约 875 条规则**（判决配置实测引用 876 个规则键，其中 1 个仅以 `off` 出现）的全量面，
零警告语义由 `--deny-warnings` 承担，死 `oxlint-disable` 指令由配置里的
`options.reportUnusedDisableDirectives` 报出（与 `--deny-warnings` 同场退 1）。eslint 已不是
lint 执行器（包保留，只作 jsPlugin 的运行时宿主）；平台格名 `ESLint 零警告` 是稳定标识，不改。
退役沿革、复评条件与已知限制见 13 §13.5.32 与该配置文件头。

## 快速排障

- 被提交门槛拦下 → 按报错点名的规范章节改；**不要用 `--no-verify`**。分支守卫 → 13 §13.6.1；
  文件结构 / 命名 → 12 §12.8；源码控制字符 → 12 §12.11；跨平台动作对照 → launch-and-build §9.5；
  CHANGELOG 碎片 → 13 §13.10.5；生成物与源同步 → 13 §13.5.5。
- 「报错指向的文件我没碰过」→ 先 `node scripts/gates/base-check.mjs <拦住你的那条>` 复算 master 基线
  （五态之分见 13 §13.6.2）；时间型判据在高负载下先隔离复跑、不许抬预算（13 §13.6.4）。
- 启动 / 构建 / 产物层的「症状 → 已知根因」全在 `docs/standards/launch-and-build.md` §5；
  端口两条链见 §1.1；起 Next 前的两项预检见 §9.1 / §9.2；日志布局见 §4。
- 用例红先定性：`pnpm exec vitest run --no-file-parallelism <文件>` 隔离重跑，串行也红才是真红（11 §11.13）。
- `.tmp/` 是本机作业目录（按生产者分目录，随时可删）；临时探针默认写 `.workbuddy/`，进 `tests/` 的跑完当场删。

## 遇到代码怪癖：当场立案，不就地绕开

读代码 / 跑门禁 / 排障时撞上「文档说 A、代码做 B」「同一件事两处各说各话」「判据的面比它自称的小」
—— 一律当场 `pnpm ship --new-issue` 立案（症状 / 当场读数 / 根因 / 期望），修不修另说；
不就地加特殊照顾绕开，也不新写启发式扫描器去「抓怪癖」（12 §18 / 13 §13.10.9）。

## 维护约定

- 改规范章节的硬约束时，同步改这里的摘要（本文件是摘要，不是第二份正文）。
- 新增 / 重命名 / 删除规范文档：更新 `docs/README.md` 索引，并按需改 `scripts/docs/doc-reading-map.mjs`
  后跑 `pnpm doc:reading-table`。
- 改 `pnpm ship` 的行为（旗标 / 退出码 / 四条红线）时同步 13 §13.6 与 `.qoder/skills/ship/SKILL.md`。

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
