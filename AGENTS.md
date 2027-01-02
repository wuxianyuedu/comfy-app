# AGENTS.md — AI 协作路由层

> 编码代理会话入口。只留任务闭环、最高红线、命令索引与规范阅读表；硬规则正文与判定证据在机器可读注册表 `pnpm ai:rules` 及 `docs/standards/**`，本文不复述细则。

## 任务闭环（六步）

1. **开工**：`pnpm check:deps-freshness`，再 `pnpm ai:brief --changed <计划路径…> --json` 取门禁 / 用例 / 规范 / 命中规则 / E2E 读数。
2. **立合同**：`pnpm ai:task start "<目标>" --path <计划路径…> --json`；按改动面自动推断 R0~R3 并默认建 `.worktrees/<taskId>` 隔离工作树。
3. **开发**：设置 `COMFY_AI_TASK_ID=<taskId>`；按 `ai:brief` 注入的规范与 `pnpm ai:rules --json` 命中规则改，视图层不新增 IO，复用优先，注释写中文。
4. **验证**：`pnpm ai:verify --json`（或 `pnpm verify:changed --json`）；只跑受影响用例用 `pnpm test:affected --json`；三者 `--json` 的 stdout 只有一个 JSON 文档。
5. **提交**：`pnpm ai:submit --id <taskId> [--title <标题>]`；R0/R1 绿后自动合并，R2 需 `--human-approved --rollback <说明>`，R3 另需 `--confirm-r3` 且禁止自动合并；PR 正文与提交信息由合同和验证证据生成。
6. **收尾**：`pnpm ai:finish --id <taskId> [--close-issue]` 归档账本、清理隔离 worktree；需要关单时显式给 `--close-issue`。

## 最高红线

- **不在 `master` 直接提交**：一切走分支 + PR；本地误提交按 13 §13.6.1 恢复。
- **提交必须过 `.githooks/pre-commit`**：禁 `--no-verify`、`--force`、`git add -A`；显式动作不推断。
- **交付只走 `pnpm ship`**：分支 → 提交 → push → PR → 等 CI → 绿了合并；细节只在 `scripts/ship/ship.mjs` 文件头与 `.qoder/skills/ship/SKILL.md`。
- **发现任何问题当场立案**：`pnpm ship --new-issue`，动手前先有自己的单；一条诉求一张单。
- **规则与证据不漂移**：改规范、执行者或测试时同步 `scripts/devtools/ai-rules-data.mjs`，并跑 `pnpm ai:rules --check`。
- **lint 零警告**：`oxlint.parity.config.mjs` 的 **874 条规则**（与 README、配置现场同源对账）全量生效，新代码不得引入警告。
- **等待要确定性**：用 `pnpm ship:wait` / `pnpm ship --result`，不在命令间插 sleep。

## 命令索引

- 上下文与规则：`pnpm gates:which --json` / `pnpm ai:brief --json` / `pnpm ai:rules --json` / `pnpm dev:query <子命令>`
- 任务生命周期：`pnpm ai:task` / `pnpm ai:verify` / `pnpm ai:submit` / `pnpm ai:finish` / `pnpm ai:report` / `pnpm ai:friction`
- 本地验证：`pnpm verify:changed --json` / `pnpm test:affected --json` / `pnpm report:session --run <taskId>`
- 工作树：`pnpm worktree:add <名>` / `pnpm worktree:remove .worktrees/<名>`
- 交付与排障：`pnpm ship` / `pnpm ship --diagnose` / `pnpm ship --gh-logs pr:<号> --brief` / `pnpm ship --status`

## 必读规范（按改动面）

下表由 `scripts/docs/doc-reading-map.mjs` 渲染（`pnpm doc:reading-table` 刷新，用例逐字比对）；要加一行改数据文件，别手改。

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

## 快速排障与维护

- 被拦按报错点名的规范章节改；「报错文件我没碰过」先 `node scripts/gates/base-check.mjs <那条>` 复算基线；时间型判据先隔离复跑别抬预算。
- 文档引用存在性核对中，被 `.gitignore` 忽略的根级运行期产物（如 `db.sqlite`）不参与判定。
- 用例红先 `pnpm exec vitest run --no-file-parallelism <文件>` 隔离重跑；`.tmp/` 是本机作业目录，临时探针默认写 `.workbuddy/`。
- 改规则：更新 `scripts/devtools/ai-rules-data.mjs` 并跑 `pnpm ai:rules --check`；改规范章节同步文档锚点与 `pnpm doc:check`。
- 周流程摩擦：`pnpm ai:friction --since 7d`（按需加 `--file-issues` 逐条立案）；口径见 `docs/guides/DEV-QUERIES.md`。
- 详见 `README.md`、`docs/README.md`、`docs/guides/DEV-QUERIES.md`；规范正文只维护一处，本文不复述。

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
