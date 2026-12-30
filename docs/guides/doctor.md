# 开发期环境体检：`pnpm doctor:env`

> 回答一句话：**我这个检出全不全、能不能直接开工。**
> 用法：`pnpm doctor:env`（只读）/ `pnpm --silent doctor:env --json`（机器读；`--json` 会自动关掉 `>>>` 回显，pnpm 的 `$ node …` banner 要靠 `--silent`）/ `pnpm doctor:env --fix`。
> 直接入口：`node scripts/doctor/doctor.mjs --json` 也只输出一份 JSON。
> `pnpm run doctor` 是保留的兼容别名。**裸 `pnpm doctor` 是 pnpm 内建的安装环境诊断，不会运行本项目体检**（ISSUE #5899）。
> Windows 双击：`tools\start\doctor.ps1`（`-Fix` 等价 `--fix`）。

## 1. 为什么需要它

本仓这一年的效率工具几乎全做在**判据侧**（`scripts/gates/**`、`ship`、`gates:which`），
而**开发期环境本身**只有几个零散的只读入口，**没有任何一个回答「我这个检出缺什么」**。
于是「新检出入职 / 换机器 / 容器里开工」这件事只能靠人记得，而**忘记的那一步不报错**：

| 现场                                    | 症状                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------- |
| `node_modules` 里装坏的原生件           | dev 起不来，而 `check:toolchain` 只判「`node_modules` 在不在」（硬规则 9）                  |
| `.env` 缺文件 / 必填项为空 / 值格式不对 | 最后一档要等 Next 打印过 `✓ Ready in` 才炸，读起来像「服务起来了但有 bug」                  |
| 库表结构                                | `isSchemaReady()` 只在启动路径上判，跳过是安全的 —— 但人想知道「建了没」得有地方问          |
| `core.hooksPath` 没接上                 | 本地提交**全部不判**，而屏幕上一个字都不说                                                  |
| `python-venv` 没跑过                    | `.mcp.json` 的 `comfy-mcp` 起不来，报「命令不存在」                                         |
| 拿 `comfy-mcp` 做片                     | prompt 绕开任务系统直投；做片请走 `comfy-workshop` / `comfy film`（边界见非开发者指南 §11） |
| `.mcp.json` 四个 server 各自的前提      | `codegraph` / `zg` 是全局工具；两个 dlx 形态要网 + pnpm                                     |

## 2. 十一项检查与它们的转调对象

**一个检查项都不新写**：每一项都转调既有入口，doctor 只做「跑一遍 + 归一 + 给下一步」。
判据仍只有一份出处（`scripts/gates/**` 与 `.githooks/pre-commit`）。

| #   | 检查项                                          | 转调谁                                                                                         |
| --- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1   | 工具链（node / pnpm）                           | `scripts/gates/check-pnpm-available.mjs` 的 `orchestratePnpm`                                  |
| 2   | 依赖 + 原生件能不能加载                         | `scripts/launcher-core/worktree.mjs` 的 `checkNodeModules` + 真 `import()`                     |
| 3   | 依赖新鲜度                                      | `scripts/gates/check-deps-freshness.mjs` 的 `runFreshnessCheck`                                |
| 4   | `.env`                                          | `scripts/devtools/env-preflight.mjs` 的 `checkEnvFile`（与启动链路同一条）                     |
| 5   | 库（文件 / 表 / schema 指纹）                   | `scripts/db/db-schema-state.mjs` 的 `probeSchemaSync` / `probeSchemaFresh`                     |
| 6   | 迁移账本（`drizzle/` ⇄ `__drizzle_migrations`） | `scripts/doctor/doctor-migrations.mjs`（只读一份，见该文件头）                                 |
| 7   | git hooks（`core.hooksPath`）                   | `git config --local --get core.hooksPath`                                                      |
| 8   | 检索 MCP（codegraph / zvec-grep）               | `scripts/platform/agent-index.mjs` 的两个探针                                                  |
| 9   | python-venv                                     | `python-venv/comfy-cli` 在不在                                                                 |
| 10  | `.mcp.json` 的 server 命令                      | `whichCommand`（**不联网**：dlx 那两个只判 pnpm 在）                                           |
| 11  | 开发实例（跨检出孤儿巡检）                      | `scripts/launcher-core/dev-instances.mjs` 的 `inspectInstances`（与 `pnpm dev:status` 同一份） |

这两个出口在报告里各占一行：第 5 / 6 项是「库」的同一次读的两个出口，

> 但它们的**下一步不同**（`db:push` vs `db:migrate`），所以分开报。

## 3. 三态与退码

| 态       | 含义                         | 退码 |
| -------- | ---------------------------- | ---- |
| `ok`     | 量到了、而且是好的           | 0    |
| `缺`     | 量到了、缺（附可执行下一步） | 1    |
| `没量到` | 拿不到读数（附原因）         | 2    |

汇总退码取十一项的**最坏值**（`没量到` 压 `缺` 压 `ok`）。这一条不是洁癖：

- 把 `没量到` 折成 `ok` 就是**假绿**（`agent:index` 的退 2 治的是同一件事）；
- 折成 `缺` 是**指的动** —— 让人去修一件根本没人查过的事；
- 一份「`.env` 缺 + 检索 MCP 没量到」的读数退 1，会让读的人以为「修完 `.env` 就好了」。

## 4. `--fix` 做什么、不做什么

只做**幂等且已确定**的三件：

1. `node scripts/install-git-hooks.mjs`（接回提交门槛）；
2. `node scripts/devtools/env-init.mjs`（生成 / 补齐 `.env`）；
3. `pnpm setup:comfy-cli-venv`（建 venv，同时生成 `comfy-mcp` 的 exe）。

**一次也不跑 `pnpm install`**：硬规则 9 —— dev server 在跑时安装，`@libsql/win32-x64-msvc`
那类原生件会被活进程锁住，EPERM 连锁失败并拖垮后续每条 pnpm 命令。装不装、什么时候装由人决定，
doctor 只把「要不要装」念出来（并提醒先 `pnpm deps:guard`）。

**另有两件必须显式点名**（#6279，默认 `--fix` 不碰）：

4. `--fix-index`：跑 `pnpm agent:index --init` 建检索索引；
5. `--fix-db`：只在「迁移账本量到了、且少于 `drizzle/` 文件数」时跑 `pnpm db:migrate`
   （**不跑 `db:push` / `db:backup`**；账本读不到就不自动迁移）。

两者都可加 `--dry-run`：只打印将要执行的命令与迁移读数，不调用子进程。改本地库 / 索引仍由人点名。

## 5. 边界（它不是什么）

- **不是门禁**：不进 pre-commit、不进 `pnpm check:all`。跑过 ≠ 环境好了。
- **不是第二套判定**：十一项全是转调；如果你在 doctor 里看到一条「自己判的结论」，那是缺陷。
- **不出机器**：全部本机读数，无网络请求（`pnpm dlx` 那两个 server 也只判 pnpm 在）。
  面向「用户报障」的诊断包是另一件事（见 `docs/guides/DEV-QUERIES.md` 与相关单子）。

## 6. 与其它入口的分工

| 入口                                                      | 答什么                                         |
| --------------------------------------------------------- | ---------------------------------------------- |
| `pnpm doctor:env`                                         | 「我这个检出缺什么、下一步是什么」（**汇总**） |
| `pnpm check:toolchain`                                    | 工具链单项，带 PATH 现场                       |
| `pnpm env:preflight`                                      | `.env` 单项（三态 + `env:init` 出口）          |
| `pnpm agent:index`                                        | 两个检索工具就绪没有                           |
| `pnpm deps:sync`                                          | 拉取更新后同步依赖（**动作**，不是读数）       |
| `pnpm status:checkout` / `inspect:runtime` / `db:inspect` | git 三列 / 端口与进程 / 库明细                 |
| `pnpm dev:status` / `dev:clean`                           | 跨检出开发实例总览 / 收孤儿（读写分开）        |
