# Windows 与跨平台规范（launch-and-build 分篇）

> 本分篇承接 [launch-and-build.md](launch-and-build.md) 的对应章节；工具链钉死项与章节索引见主文档。

## 8. Windows 入口规范：一律 .ps1，禁用 .bat / .cmd / .vbs

> 2026-09-04 制定（ISSUE #23）。仓库内**不再保留任何 `.bat` / `.cmd` / `.vbs` 入口**，
> 全部改为 `.ps1`；新写入口若出现这些后缀会被 `scripts/gates/check-file-structure.cjs`
> 的 R7 规则在 pre-commit 阶段直接阻断。

### 8.1 为什么禁用

1. **中文必乱码**：`.bat` 由 cmd.exe 解释，走系统 ANSI 代码页（简体中文环境 GBK）。
   中文字面量与子进程（pnpm / cargo / next）输出的 UTF-8 字节在 cmd 窗口与重定向
   日志里双重失真，只有顶层一行 `chcp 65001` 救不回来（子进程输出仍按 GBK 解码）。
2. **入口被迫变成哑壳**：为绕开乱码，历史写法是「`.bat` 里不写中文、不写逻辑，只
   `powershell -File scripts\xxx.ps1`」。结果是本该在入口做的自检与提示全部下沉，
   入口退化成一层没有价值的间接跳转，新增入口还要手抄一遍 `%~dp0\..\..` 路径魔法。
3. **能力天花板低**：进程树回收、退出码透传、双击场景暂停这些需求在 `.bat` 里只能
   靠 `%errorlevel%` + `pause` + `cmdcmdline` 取巧；`.ps1` 有 `Start-Process -Wait
   -PassThru`、`$LASTEXITCODE`、`Get-CimInstance` 等一等公民手段。
4. **双语言维护成本**：`.bat` 与 `.ps1` 是两套语法，改一处常忘另一处；`.vbs`
   （原 `start-tauri.vbs`）更是第三种语言，只为实现「隐藏窗口启动」。

### 8.2 现在的分层

| 层             | 位置                                                                    | 职责                                                                                        |
| -------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| 入口（双击用） | `tools/<分类>/*.ps1`（启动类 `tools/start/`、构建类 `tools/build/` 等） | 定位项目根、打印中文提示、调用逻辑脚本、透传退出码、双击场景等待按键                        |
| 逻辑           | `scripts/*.ps1`、`tools/scripts/*.ps1`                                  | 环境检查 / 构建 / 编排 / 日志落盘                                                           |
| 公共库         | `scripts/entry-common.ps1`                                              | `Get-ProjectRoot` / `Get-Pwsh` / `Invoke-Entry` / `Complete-Entry` / `Test-IsDoubleClicked` |

> **根目录不再放双击入口**（ISSUE #29，2026-09-04）：6 个启动入口曾平铺在仓库根，与
> `package.json` / `tsconfig.json` 等工程配置混排，既看不出「哪些是入口」，也让根目录
> 随入口增长持续膨胀。现统一归入 `tools/start/`，与 `tools/build/`、`tools/shadcn-registry/`、
> `tools/database-studio/` 同构；根目录只保留工程配置与文档。入口的 discoverability 由 README 的
> 入口清单承担，不靠「铺在根目录第一眼看见」。该约束由 `scripts/gates/check-file-structure.cjs`
> 的 R9 规则在 pre-commit 阶段强制（详见 §12.8）。

入口映射（改逻辑时别改错文件）：

| 入口                                                                  | 逻辑                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `tools/start/start-web.ps1`                                           | `scripts/dev-launcher.ps1`（入口）→ `scripts/dev-launcher.mjs`（编排）                  |
| `tools/start/start-tauri.ps1`                                         | 直接启动 `src-tauri\target\release\{{shell.app.exe}}`（**唯一入口**，编排由壳自己承担） |
| `tools/start/start-tauri-dev.ps1`（隐藏窗口，原 `.vbs`）              | `scripts/dev-launcher.ps1 -Tauri` → `dev-launcher.mjs --mode tauri`                     |
| `tools/start/run-local.ps1`                                           | `scripts/devtools/prepare-local-run.ps1`                                                |
| `tools/start/verify-quality.ps1`                                      | `scripts/gates/quality-gate.ps1`                                                        |
| `tools/start/sync-lint.ps1`                                           | `scripts/devtools/sync-lint.ps1`                                                        |
| `tools/start/register-comfyapp-protocol.ps1`                          | `scripts/devtools/install-comfyapp-helper.ps1`                                          |
| `tools/start/start-desktop.ps1`（原 `run-desktop.bat`，自检逻辑内联） | —                                                                                       |
| `tools/build/*.ps1`                                                   | `tools/scripts/*.ps1`（同名）                                                           |
| `tools/shadcn-registry/start-shadcn-registry.ps1`                     | `tools/scripts/start-shadcn-registry.ps1`                                               |
| `tools/database-studio/start-database-studio.ps1`                     | `tools/database-studio/start-database-studio.logic.ps1`                                 |

### 8.3 一次性前置：让双击真的执行 .ps1

Windows 对 `.ps1` 的默认双击动作是**用记事本打开**（安全默认）。首次使用前需把
文件关联改成「用 PowerShell 运行」，仓库提供一次性脚本（只写 `HKCU`，免管理员）：

```powershell
# 资源管理器里右键本文件 →「使用 PowerShell 运行」，或在终端执行：
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\devtools\enable-ps1-double-click.ps1
```

它写入 `HKCU\Software\Classes\Microsoft.PowerShellScript.1\Shell\open\command`，
撤销：

```bat
reg delete "HKCU\Software\Classes\Microsoft.PowerShellScript.1\Shell\open\command" /f
```

> 关联生效后**任意** `.ps1` 双击都会执行（包括下载来的可疑脚本）；不希望如此就撤销。

### 8.4 编写新入口的三条规则

1. **入口不写业务逻辑**，只做定位 → 调用 → 收尾，逻辑下沉到 `scripts/`；
2. 以 UTF-8 **with BOM** 保存（Windows PowerShell 5.1 读无 BOM 的脚本会把中文按
   GBK 解码——与 `.bat` 乱码同源，别在 `.ps1` 上重蹈覆辙，见 §5）；
3. 收尾统一走 `Complete-Entry`，让「双击时暂停、终端调用时直接退出」的行为一致，
   不再需要旧 `.bat` 的 `no-pause` 参数传递约定；
4. **放 `tools/<分类>/`，不放仓库根**（R9，见 §8.2 与 12 章 §12.8）。新增入口前先
   看 `tools/` 下是否已有同分类目录，没有再新建——分类目录按用途划分（start /
   build / registry / studio），不要按人名或临时用途建目录。
5. **碰 `scripts/entry-common.ps1` 时遵守 StrictMode**。本库顶部是
   `Set-StrictMode -Version Latest`：引用一个**没有声明**的变量（哪怕只是漏进了
   `param()` 之外的某处判断）**不是返回 `$null`，而是当场终止整个入口**。它躲得过
   所有门禁——`.ps1` 的解析期不报错，`pnpm lint` / `tsc` / 结构门禁都读不到——所以
   规则是：**只在 `param()` 里声明、只在函数体里用**，别在公共库留「以后可能会用到」
   的可选开关（历史上正是这么一个没人传的 `$NodeScript`，让全部走 `Invoke-Entry`
   的双击入口同时不可用）。回归测试 `tests/entry-common-strict-mode.test.ts`。

### 8.6 tools/ 目录分类（新增入口放哪）

| 目录                     | 放什么                                                         | 现有入口                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tools/start/`           | **启动/初始化类**：起 dev server、起桌面壳、环境自检、质量门禁 | `start-web.ps1`、`start-tauri.ps1`（双击即启，直启 `{{shell.app.exe}}`）、`start-tauri-dev.ps1`、`start-desktop.ps1`、`run-local.ps1`、`verify-quality.ps1`、`sync-lint.ps1`、`register-comfyapp-protocol.ps1` |
| `tools/build/`           | **构建打包类**：编译壳、组装 standalone 资源、重建 static      | `build-all.ps1`、`build-standalone.ps1`、`build-tauri-release.ps1`、`rebuild-static.ps1`                                                                                                                       |
| `tools/shadcn-registry/` | 团队 shadcn Registry                                           | `start-shadcn-registry.ps1`                                                                                                                                                                                    |
| `tools/database-studio/` | 数据库工具（Drizzle Studio）                                   | `start-database-studio.ps1`                                                                                                                                                                                    |
| `tools/scripts/`         | 上述入口对应的**逻辑脚本**（与入口同名不同层）                 | `build-*.ps1`、`start-shadcn-registry.ps1`、`Log-Common.ps1`                                                                                                                                                   |

入口与逻辑同名时靠**目录**区分（`tools/build/build-all.ps1` 是入口、
`tools/scripts/build-all.ps1` 是逻辑）；同目录内无法同名时用后缀区分，如
`tools/database-studio/start-database-studio.logic.ps1`。

### 8.5 排障补充：双击 .ps1 只是打开了记事本

| 症状                                         | 根因                                                               | 对策                                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 双击入口用记事本打开了脚本、没有执行         | 未做文件关联（§8.3 的一次性前置没跑）                              | 右键 `scripts/devtools/enable-ps1-double-click.ps1` →「使用 PowerShell 运行」                                                                       |
| 双击闪一下就没了，看不到报错                 | 入口已执行并快速退出；`.ps1` 退出后窗口随之关闭                    | 入口在双击场景（父进程是 explorer）会自动暂停，见 `Complete-Entry`；若仍闪退说明脚本在收尾前抛异常，改用终端执行 `pwsh -File .\入口.ps1` 看完整输出 |
| 终端执行提示「禁止运行脚本」                 | 机器执行策略为 Restricted                                          | `pwsh -ExecutionPolicy Bypass -File .\入口.ps1`（入口内部已自带该参数，直接双击不受影响）                                                           |
| 报 `无法检索变量 '$xxx'，因为尚未设置该变量` | 入口公共库在 `Set-StrictMode -Version Latest` 下引用了未声明的变量 | 把该变量补进 `param()`，或删掉这条没人传的分支——**不要**降级 StrictMode（它挡的是本来会静默取 `$null` 的错）。见 §8.4 第 5 条                       |

## 9. 跨平台模式（Linux / macOS，零 `.ps1` 依赖）

> 2026-09-14 制定，2026-09-15 扩到「启动全链路 + 桌面壳」
> （后续）。**适用范围**：在 Linux / macOS / CI 上开发前端、
> 业务逻辑，并构建桌面壳的人。
>
> - §9.1 纯 Web 链路（`pnpm dev` / `pnpm build` / `pnpm start`）
> - §9.3 桌面壳的跨平台构建与运行（`pnpm tauri build`）
> - §9.4 仍**未**解决的部分（comfy-cli venv、`.ps1` 启动链、e2e、保活语义）

### 9.1 这条链路怎么跑

```bash
pnpm install
pnpm env:init               # 必须：生成/补齐 .env（随机密钥 + 本地 OAuth 占位值）
pnpm db:push                # Drizzle 同步表结构（经 scripts/db/db-push.mjs，见下方「建库」）
pnpm dev                    # 经 scripts/dev.mjs 解析端口（缺省按检出路径推导）
```

**`next dev` 会改仓库根的 `AGENTS.md`（Next 16 的 `agentRules`）**：
Next 16 默认在开发服务器启动时往 `AGENTS.md` 末尾追加一段 `nextjs-agent-rules`
（给 AI 代理看的 Next 版本提示）。本仓已在 `next.config.js` 设 `agentRules: false`
明确关闭——本仓的 `AGENTS.md` 是入库的协作规范，那段追加只会制造一处与本次工作
无关的稳定脏改动（每次 dev 都重写一遍，删掉它下次还会写回来，`pnpm ship` 的
「工作树干净」检查会被它绊住）。若在旧检出上看到 `M AGENTS.md` 且 diff 是这一段，
还原掉即可；不要当成自己改坏了规范文件。

**`.env` 引导（`pnpm env:init`）为什么不能只写 `cp .env.example .env`**：
`src/env.js` 的 createEnv 配了 `emptyStringAsUndefined: true`，而
`.env.example` 里 `BETTER_AUTH_SECRET` 与两个 `BETTER_AUTH_GITHUB_*` 正是
**空串** —— 空串等价于「没给」，于是照文档 cp 出来的人拿到的是
`Invalid environment variables`，看不出是「值留空」。Windows 侧一直有
`scripts/devtools/prepare-local-run.ps1` 的第 4 步自动补齐（随机密钥 + 占位值），
**Linux / macOS 此前没有任何等价物**。`scripts/devtools/env-init.mjs` 就是那份能力
（与 .ps1 同款口径：`BETTER_AUTH_SECRET` 用 64 位随机 hex、OAuth 两项填
本地占位值，其余行原样保留），幂等、不覆盖已有配置。详见 §9.2 第 6 条。

`dev.mjs` / `start.mjs` 在**起 Next 之前**做同一份预检（`scripts/devtools/env-preflight.mjs`）：
未就绪即打印可行动作并非零退出。这条是必需的——否则 Next 会先打印
`- Local: http://localhost:<port>` 与 `✓ Ready in 77ms`，**之后**才抛
`Failed to load next.config.js`：用户读到的是「起来了但报错」，而真相是端口
无人监听；且旧提示里的小贴士指向 `tools/start/run-local.ps1`（Windows 专属，
与本模式的零 `.ps1` 依赖相悖）。

**「别人加了新的 `.env` 键，我怎么想起来补」——启动器会念**：
`pnpm env:init` 只补缺、不覆盖，但此前没有任何时刻提醒人去跑它——
不经过 `pnpm ship` 的人永远看不到那一格。现在启动应用的几条入口都会做一次
非阻断读数（`envInitHint`）：`dev-launcher.mjs` 在环境预检**通过之后**、
工具链门禁之前；`pnpm dev` / `pnpm start` 两条直达入口则在共用预检
`exitIfEnvNotReady` 通过后念同一句（编排器那条路的子进程输出进日志文件，
屏幕上不会重复）。`.env` 若缺 `.env.example` 里未注释的键，就打印一行
`环境配置提醒：.env 缺 N 个 .env.example 里的键：… ⇒ pnpm env:init`（WARN）。
补齐面与这条读数共用 `missingEnvKeys`（`env-preflight.mjs`），所以「念出来的键」
与「真补上去的键」不会分叉。**只念不改**：不写文件、不改退出码；`.env` 缺失时
由上面那条阻断提示给出口、这一格不重复念，`SKIP_ENV_VALIDATION` 下静默。

**建库（`pnpm db:push`）为什么不能直接写 `drizzle-kit push`**：它在需要交互确认
时会在无 TTY 环境（CI、脚本、远程会话、容器）报 `Interactive prompts require a
TTY terminal` 后 **exit 0**，并把 `db.sqlite` 留成 **0 字节**。此时 `/`、
`/api/health` 都 200，只有真实业务路由 500（`no such table`）——**看起来通了**
比直接失败更难查（§9.2 第 3 条禁止的静默失败形态，历史上 `db:push` 就这么潜伏过）。
现在 `pnpm db:push` 走 `scripts/db/db-push.mjs`：

- **写库前先拿一份不写库的语句清单**：不带 `--force` 跑一次 diff，
  drizzle 在无 TTY 上会把待执行语句列出来后退出、库不动；只要这批不全在
  「建表 / 建索引 / 加列」白名单里，就把清单连同人话解释交回、非零退出。
  `--force` 直接执行时「表还在、结构也收敛」，下面两道复核都看不出数据被清空；
- 以 `--force` 运行（无交互、幂等；已有 schema 时输出 `No changes detected`）；
- **复核库里到底有没有表**——不看 drizzle-kit 的退出码（它在无 TTY 上正是
  「报错但 exit 0」，退出码在这条链路上不是事实来源）；
- **复核表结构**（不只是「有没有表」，2026-09-20 补）：「有表」不等于「表就是
  schema 说的那张」——实测现场：`workflowTemplate` 留着历史版本删过的列，新建
  工作流直接 `NOT NULL constraint failed: workflowTemplate.graph`，而上面两道
  出口都报绿。判据是「**再跑一次 push 必须说 `No changes detected`**」；它补的
  正是同一条坑的第二种形态：无 TTY 时交互提示被静默吞掉 —— 旧形态是「库被清空」
  （表数为 0，旧判据能抓到），新形态是「库原样不动」（旧判据抓不到）；
- 复核失败即**非零退出**并打印可行动提示，绝不把「留了个空库」当成功；
- 成功后把 **schema 指纹**登记进库（`PRAGMA user_version`，见下），供启动链路
  判断「库是不是当前这版 schema 建的」。

> `--force` 的语义是「自动批准会丢数据的语句」（drop column / 重建表等）。
> 首次建表与增量加表都没有丢数据的语句，无风险；但**当 schema 变更需要丢弃
> 既有数据时它会直接执行而不询问**——那时请先备份，或改用 `pnpm db:generate`
>
> - `pnpm db:migrate` 审阅 SQL 后再应用（它是 `scripts/db/db-migrate.mjs`：先判决 `drizzle/` 里有没有迁移，再跑，最后按库里的真事实复核 —— 不看 drizzle-kit 的退出码）。
>
> **状态栏「立即同步」会先尝试保数据**：它先拿一份不写库的清单，
> 遇到 falsy-0 加列那种「清表 + 带 DEFAULT 的 ADD」时，跳过 `delete from`、
> 直接执行等价 `ALTER TABLE … ADD … DEFAULT 0 NOT NULL`，再按 force 收剩余的
> 安全语句（建索引等）。只有保不了数据的删列 / 重建表才按用户在确认弹窗里
> 确认的丢数据口径走；保数据 ADD 执行失败时停在该档、不退回清表。
> 实测（库副本，38 行 task）：同步后 `sortOrder` 补上、索引重建、38 行原样保留，
> 指纹登记为当前 schema。
>
> **新增 NOT NULL 整数列别指望 `db:push`**：drizzle-kit 0.31
> 把 falsy 的 `0` 当成「没有默认值」，于是给新列生成的计划是
> `delete from <表>;` + `ALTER TABLE <表> ADD …` —— 清表后才加列。
> `db:push` 的护栏只负责在写库前把清表计划拦下，不会替你决定数据能不能丢。
> 实测 `.default(sql`0`)` 虽能消掉清表语句，却会让 drizzle 的二次收敛判据永远
> 认为表结构有差异（`db-migrate-equivalence` 会红），**不是**可直接照搬的替代写法。
>
> **安全出口按库的账本形态分流**（ 修正，原话把出口写成通用路径、实测在
> push 维护的本地库上整条走不通）：
>
> - **账本为空的 push 库**（本地开发检出的常态，`__drizzle_migrations` 不存在）：
>   `db:migrate` 会从 0000 全量重放、撞既有表 —— **走不通**。保数据的收敛路径 =
>   状态栏「立即同步」（同步内核会先跳过清表、只补列，见上一段），或手动补上
>   被拦的那条列（`ALTER TABLE <表> ADD <列> integer DEFAULT 0 NOT NULL`，
>   SQLite 支持带常量默认值的 NOT NULL 列、存量行回填默认值），再重跑
>   `node scripts/db/db-sync.mjs`（剩余计划全是安全语句，自动应用并登记指纹）。
>   实测读数与完整现场见。
> - **账本与迁移配套的库**（`db:migrate` 日常维护、账本条数与迁移文件一致）：
>   走 `pnpm db:generate` + `pnpm db:migrate`，先审阅生成的 SQL（正确形态是
>   `ALTER TABLE <表> ADD <列> …`），确认无清表 / 删列语句再应用。
>
> 撞上 stale 提示时「按提示人工跑一次 `db:push`」这个动作**对含 `delete from`
> 的批次不成立**（`--force` 会执行清表；不带 force 则当场拦下）——先按上面
> 两条分流判断；push 库首选状态栏「立即同步」（保数据优先），全流程不需要
> 手工 SQL。`pnpm db:push` 的失败输出也会把可保数据的等价 ADD 列出来。

**两条建库路「结构等价」不等于「物理同序」**（写在 `db:migrate` 旁边是因为
只有读这两条路的人才会撞上它）：`db:migrate` 给一张已存在的表补新列只能走
`ALTER TABLE … ADD COLUMN`，**新列必然追加在表尾**；`db:push` 按 `src/server/db/schema.ts`
的声明序建表，新列落在声明它的那个位置。于是同一份 schema 经两条路建出来，
**列名 / 类型 / NOT NULL / 主键全同，而列的排列不同**。

- SQLite 的列序没有语义，本仓读侧全部按名取列（drizzle 生成的 select 是列名列表；
  没有一个 `SELECT *` 靠位置取值的地方）⇒ 「顺序不同」不是劣化，不必修。
- **不许**为了让两条路同序去改 `drizzle/` 里的迁移（把 `ADD COLUMN` 换成重建表）：
  版本化迁移的含义就是按时间累积 DDL，为了让判据舒服而重写它，动的是出厂件。
- 等价判据 `tests/db-migrate-equivalence.test.ts` 因此比**列集**（`diffColumns` 报
  「migrate 侧缺哪几列 / push 侧缺哪几列」），放弃的那一维由两条用例自证：一条拿构造样本钉
  「少列 / 换类型 / 丢 NOT NULL / 丢 PK 照样报」，一条往两个库各插**同一行**、按各自的物理序
  `SELECT`、再按列名归一后逐字段比。判据注释里写明这不是「把比较面改松让红消失」。
- 这一条原本是收尾时明确留下的残余（并行会话在评论里写了「需要拍板，
  所以这条我不动测试」），而那张单随后以 `completed` 关闭 —— 按 §13.10.9
  「关的是整张单，未处置的条目要转成新单」，它现在的号是 ****。

**三道防线一起看**（实测）：

| 时点 | 探针                                                                              | 空库 / 结构过期时的表现                                                                                                                                                                                                                                   |
| ---- | --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 建库 | `scripts/db/db-push.mjs` 数用户表 + 复核结构收敛                                  | 非零退出 + 可行动提示                                                                                                                                                                                                                                     |
| 启动 | `scripts/dev.mjs` / `start.mjs` / `dev-launcher.mjs` **后台** spawn `db-sync.mjs` | **不阻塞启动**；**空库与结构过期走同一条自动路径**（见下），进度与结果经 `GET /api/schema` 透出，状态栏显示「同步中 / 已同步请刷新 / 需人工同步」                                                                                                         |
| 运行 | `GET /api/health` 一并探 schema 就绪度                                            | 503 + `db: "empty"`（此前只探 `SELECT 1`，空库照样回 `db: up`，探针因此漏报整档）；探活本身失败 → 503 + `db: "down"`（`pingDatabase` 返回 promise，路由**必须 await**：不 await 就必然回 200 `db: up`，rejection 游离在外，外部探针看到的是「永远健康」） |

**「拉了含 schema 变更的代码之后要不要记得跑 `pnpm db:push`」——不需要了；
全新检出（连库文件都没有）同样不需要**（2026-09-20 起，2026-09-22 补齐空库这档）：
启动脚本在把 Next 拉起来的**同时** spawn `scripts/db/db-sync.mjs`
（`spawnSchemaSync`，**不等它返回**），由它跑一次
`scripts/db/db-schema-state.mjs::ensureSchemaCurrent`。判据是 **schema 指纹**
（`src/server/db/*.ts` 的内容哈希，`db:push` 成功后写进库的 `PRAGMA user_version`；
用内容哈希而不是 mtime，因为拉取会改 mtime 却不一定改内容）：

| 情况                                                 | 行为                                                                                                                                                            |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **库里一张表都没有**（新检出 / 空库 / 0 字节库文件） | **自动建表**：不走指纹闸门（空库给不出可信基线），直接进同一条「dry-run → 白名单 → 自动应用」——首次建表只产生 `CREATE TABLE` / `CREATE INDEX`，全在安全白名单里 |
| 指纹一致                                             | 毫秒级通过，**不起 drizzle**（起一轮约 17 秒，而这一步每次启动都要走）                                                                                          |
| 指纹不一致 + 待执行语句只有「建表 / 建索引 / 加列」  | **自动应用**（约 30 秒：dry-run + 应用）后登记指纹                                                                                                              |
| 指纹不一致 + 含「删列 / 重建表」                     | **不自动执行** —— 那是丢数据的决定，必须由人做：把语句列出来，提示跑 `pnpm db:push`（它带 `--force`）                                                           |

**为什么空库那档必须自动建**（2026-09-22，实测现场）：它过去是 `ensureSchemaCurrent`
的**提前返回分支**（`return { state: "missing" }`），而「跑 `pnpm db:push`」这条提示
的出口写在**页面状态栏**上——页面却要等就绪判定通过才会打开。于是链路自相矛盾：
`/api/health` 恒返回 503（`db: "empty"`）→ 启动器的就绪判据只认 2xx，把 503 归进
「普通未就绪」→ 空等满 `READY_TIMEOUT_MS` 后回收整棵树，用户看到的是「双击后卡三
分钟、应用自己消失」，而那句该做的话始终没机会说出来。现在三道出口都补齐：
`ensureSchemaCurrent` 自动建表（建不起来才如实报 `missing`）、`classifyProbe` 多了
`schema-not-ready` 一档（`db ∈ {empty, unknown}`，连中 8 次即在超时前把话说出来）、
超时出口把「最后一次探测是哪一档」与真正的日志一起给出（见 §5 对应行）。

**为什么不等它**：drizzle 一轮约 17 秒、同步一次 15~30 秒。此前是「先同步、再起
Next」，用户要盯着空窗等半分钟才看到页面；现在等待时间还给用户，**页面自己会说
「数据库同步中…」**——同步期间库结构可能还是旧的、业务请求会 500，页面不说这句，
用户看到的就是一个报错页，无从判断该等还是该去查别的（「静默失败」最贵的形态）。

**状态怎么跨进程传到页面**：写它的是启动脚本 spawn 的子进程，读它的是 Next 进程，
两者唯一的交汇处就是磁盘 —— 子进程把结果写进 `log/schema-sync.json`（`log/`
已在 `.gitignore`），`GET /api/schema` 读出来透出，底部状态栏
（`use-schema-sync-status` + `BrowserStatusBar`）据此说四种话：

| phase               | 状态栏   | 说什么                                                                       |
| ------------------- | -------- | ---------------------------------------------------------------------------- |
| `syncing`           | 灰蓝     | 数据库同步中…（让它等，别去查数据库）                                        |
| `synced`            | 绿色可点 | 数据库已同步 · 点此刷新（一次性事件：只在第一眼提示，且只在 2 分钟内当回事） |
| `missing` / `stale` | 红色     | 数据库表还没建 / 结构过期 · 跑 `pnpm db:push`（给命令，不给安慰）            |
| `ready` / `unknown` | 不占位   | 指纹一致（最常见）或还没探到 —— 状态栏不该常驻一个「一切正常」的格子         |

判据里「哪些语句算安全」建在 `drizzle-kit push` **被 TTY 挡下时的那一次输出**上：
`drizzle.config.ts` 开着 `strict: true`，它会先把待执行语句列出来、再要求确认，
而无 TTY 里确认弹不出来、它原地退出且**库不动** —— 那一次恰好是一份免费的 dry-run。
白名单是**白名单**（只认 `ALTER TABLE … ADD` / `CREATE TABLE` / `CREATE INDEX`）
而不是黑名单：漏认的代价落在「交人工」一侧 —— drizzle 换了输出格式最多让用户多跑
一次命令，不会让我们替他把列删了。

全链路**不调用任何 `.ps1` / `pwsh` / `taskkill`**：

| 环节        | Linux 上的实现                                                                                                                                                                                                                                                                                                                                                                                          | 平台判断位置                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 入口        | `pnpm dev` → `node scripts/dev.mjs`                                                                                                                                                                                                                                                                                                                                                                     | 无分支（Node 脚本本身跨平台）                                                                                                                                             |
| 完整编排    | `node scripts/dev-launcher.mjs`（预检 / 缓存 / 拉起 / 就绪 / 回收 / 进度快照，与 `.ps1` 同契约）                                                                                                                                                                                                                                                                                                        | §3.3；平台机制差异只在这一处                                                                                                                                              |
| 端口        | `.env` → 路径推导（3200~3999）→ 兜底 3100                                                                                                                                                                                                                                                                                                                                                               | `scripts/app-port.mjs`，规范化只对相对路径 resolve（§1.1）                                                                                                                |
| 进程树回收  | `process.kill(-pid)` 杀进程组                                                                                                                                                                                                                                                                                                                                                                           | `src/lib/process/kill-process-tree.ts`（§3.1）                                                                                                                            |
| 进程探测    | POSIX：`ps -eo pid,args` 查命令行；监听端口用 `/proc/net/tcp{,6}`（LISTEN 的 socket inode）∩ `/proc/<pid>/fd` 的 `socket:[…]`（**POSIX 侧不依赖 `lsof` / `ss` / `netstat`** —— 很多发行版默认不装，缺它时探测会静默返回 null，正是 §9.2 第 3 条禁止的形态）。Windows：`Get-CimInstance Win32_Process -Filter`（进程名过滤下推到 WMI，不做全表枚举）查命令行；监听端口用系统自带的 `netstat -ano -p TCP` | `src/lib/comfyui/proc-detect.ts`。Windows 侧的两条都用系统自带能力且**不额外起 PowerShell 查端口**，与启动器侧 `scripts/launcher-core/procs.mjs` 的 `netstat -ano` 同口径 |
| 解释器发现  | `.venv/bin/python3` / `.venv/bin/python` + `lib/python3.x/site-packages`                                                                                                                                                                                                                                                                                                                                | `src/lib/comfyui/launch-path.ts`                                                                                                                                          |
| 打开浏览器  | `xdg-open`                                                                                                                                                                                                                                                                                                                                                                                              | `src/lib/shell/open-in-browser.ts`                                                                                                                                        |
| Ollama 关闭 | `pkill -TERM -x ollama`                                                                                                                                                                                                                                                                                                                                                                                 | `src/app/api/llm/ollama-stop/route.ts`                                                                                                                                    |

### 9.2 平台判断的统一约定

新增任何「只在一个平台成立」的依赖时，按下面三条落位，不要散在各处：

1. **判据收在一处**：进程树机制 → `src/lib/process/kill-process-tree.ts`；
   解释器可执行名与目录布局 → `src/lib/comfyui/launch-path.ts` 的
   `INTERPRETER_NAMES` / `venvDirs`。调用方表达意图（「回收这棵树」、
   「找解释器」），不自己摸 `process.platform`。
2. **不引入发行版可选的二进制**：`lsof` / `pstree` / `pwsh` 都可能不在。
   优先用 Node 内建（`process.kill`、`fs`、`os.homedir()`）。
3. **失败路径要有出口**：平台不支持某项能力时，给可行动的提示
   （如「请在 ComfyUI 自己的终端里关闭」），不要静默返回 null —— 静默失败
   比抛错更难排查（§5 多条事故同源）。
4. **不依赖 TTY**：任何会被 CI / 脚本 / 容器调用的命令，都要在
   `stdin`/`stdout` 不是终端时也能给出确定结果。`drizzle-kit push` 无 TTY 时
   「报错 + exit 0 + 留空库」正是这条的反例（见 §9.1 建库）；判据落在
   `scripts/db/db-push.mjs`。新增这类封装时，**结果复核不要看退出码**——
   以「目标状态是否真的达成」为准。
5. **默认端口只定义一次，两侧共用同一常量**（P1）：ComfyUI 的默认
   端口（`COMFYUI_DEFAULT_PORT`，`src/lib/app-settings/index.ts`）同时被**连接侧**
   （`client.ts` 的 `resolveComfyBase()`）与**拉起侧**（`lifecycle.ts` →
   `buildSpawnArgs` 的 `defaultPort`）读取，视图文案也要显示它。此前连接侧硬编码
   8188、`lib/core/config.ts` 的 schema 默认值又写了一遍裸地址，几处从未对过——
   单看每一处都「没毛病」，这正是它能潜伏的原因，而分叉的表现是**静默连到另一个
   实例**（用户读到的是上传失败 / 端口漂移）。门禁
   `scripts/gates/check-comfyui-port-contract.cjs`（挂在 `.githooks/pre-commit`）把这条变成可失败
   的断言：常量单点、两侧共用、`buildSpawnArgs` 的 `>0` 口径、源码无裸端口字面量。
   回归测试见 `tests/comfyui-port-contract.test.ts`（契约）与
   `tests/check-comfyui-port-contract.test.ts`（门禁自身）。
6. **`.env` 的生成与预检走跨平台入口，不依赖 `.ps1`**：
   生成/补齐用 `scripts/devtools/env-init.mjs`（`pnpm env:init`，与 Windows 的
   `prepare-local-run.ps1` 第 4 步同口径），预检用 `scripts/devtools/env-preflight.mjs`
   （`dev.mjs` / `start.mjs` 共用）。三条判据缺一不可：
   - **空串等于没给**：`src/env.js` 配了 `emptyStringAsUndefined: true`，
     所以 `.env.example` 的 `KEY=""` 不能算「已配置」——判据必须查「非空」，
     只看「文件在不在」会让 `cp .env.example .env` 被误判为就绪；
   - **预检必须在起 Next 之前**：否则 Next 先打印 `✓ Ready` 再抛错，用户读到的是
     「起来了但报错」，而端口其实无人监听（同族形态见 §5「先 ✓ Ready 再崩」）；
   - **提示里不得出现 Windows 专属入口**：旧实现在缺文件时提示「双击
     `tools/start/run-local.ps1`」，与本模式的零 `.ps1` 依赖直接矛盾。
     回归测试见 `tests/linux-env-bootstrap.test.ts`（含真跑 `env-init.mjs` 与
     `dev.mjs`，反向验证：还原旧入口/去掉预检，对应用例必失败）；

- **「怎么想起来跑」也有执行者**：启动应用的那几条入口在预检
  通过后做一次非阻断读数（`envInitHint`；`dev.mjs` / `start.mjs` 挂在共用的
  `exitIfEnvNotReady` 上），缺 `.env.example` 里未注释的键就打一行
  `pnpm env:init` 的提醒——只读、不写文件、不改退码，且与补齐面共用
  `missingEnvKeys`（判据只有一份）。
  - **`src/env.js` 里那段探测「项目根在不在 `.env`」的形态只有 `import.meta.url` 是活的**
    （本仓唯一一条被打包器看到的这类语句）：`import.meta.dirname` /
    `import.meta.filename` 是 **Node 的 ESM 运行时**属性，而本文件会被 Turbopack 重写 ——
    产物里 `import.meta` 只被合成一个取值器（实测读数
    `var __TURBOPACK__import$2e$meta__ = { get url () { return __turbopack_context__.F("src/env.js") } }`，
    读物是 `.next/dev/server/chunks/src_env*.js`），`dirname` 那一位是 `undefined`，
    `join(undefined, …)` 当场 `ERR_INVALID_ARG_TYPE`，而炸的时机是 `next build` 的
    **collect page data** ⇒ 表现是「`pnpm build` 整档红」而不是「`.env` 没找到」。
    `scripts/**` 里那 141 处 `import.meta.dirname` **是对的**（纯 Node 宿主，不进打包图），
    所以这条边界的口径是「**在会被打包的那一侧**（`src/**` 非测试）不许用那两位」，
    不是全仓禁用 —— 判据 `tests/env-import-meta-shape.test.ts` 双向钉着（它读磁盘文本、
    不在 import 图里，故登记进固定清单，见 §13.5.8 那一族的「在册 ⇄ 出勤」）。
    **第二个形态更要紧**：`SKIP_ENV_VALIDATION` 的短路必须排在**任何 fs/path 动作之前**。
    原来写的是「先算路径、只在用结果时看旗标」，于是两个**显式声明跳过校验**的执行者
    （`.cnb.yml` 的构建档、`standalone-runtime-env.mjs` 的桌包运行期）照样在那一行上炸 ——
    表现是「我按你说的跳过了，却红在你没跳过的那一步」。旗标语义是「整段跳过」，
    连 `await import("node:fs")` 都不该发生；出厂件那一侧因此根本不去探
    「构建机上那份 checkout 的 `.env`」在用户机上存不存在（那条探针对桌包是没有意义的，
    §7.3 的减法本就不让 `.env` 进包）。缺文件那句现在**带出探测的绝对路径**，
    真报出这一句时第一样要看的证据就在同一行（§5「桌包启动即报 `MissingEnvFileError`」那一族）。

### 9.3 桌面壳的跨平台（`pnpm tauri build`）

壳侧此前**整条都是 Windows 独占**：`Cargo.toml` 的 `windows` crate 是无条件
依赖、`mod single_instance` 无 cfg 门控、sidecar 写死 `node` 的 Windows 形态、
`kill_sidecar` 写死 `taskkill`、`resolve_project_root()` 校验
`dev-launcher.ps1` 是否存在（Windows 入口文件）。四项都会在 Linux / macOS 上直接炸：

| 症状                                                                     | 根因                                                                                            | 现在的判据                                                                                                                                                                          |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `error[E0425]: cannot find type IMarshal in windows_core::imp`           | `windows` crate 无条件依赖；`windows-future` 子 crate 在非 Windows 上没有该 COM 接口            | Cargo 的 `[target.'cfg(windows)'.dependencies]`                                                                                                                                     |
| `mod single_instance` 编不过 / 单实例失效                                | 模块只有 Windows 实现（`CreateMutexW` / `CreateEventW`）                                        | 模块内 `#[cfg(windows)]` / `#[cfg(not(windows))]` 双实现，调用点不分叉                                                                                                              |
| ``resource path `binaries/node-x86_64-unknown-linux-gnu` doesn't exist`` | `build-desktop.mjs` 只产出 `node-<triple>.exe`                                                  | `sidecarFileName()`（Node 侧）与 `sidecar_binary_name()`（Rust 侧）同一判据                                                                                                         |
| 壳退出后 sidecar 与 next-server 仍在跑                                   | `kill_sidecar()` 是 `taskkill`，在 POSIX 上等于不执行                                           | 两道：`tauri-plugin-shell` 的 `CommandChild::kill()`（跨平台机制由插件选）**加上** `scripts/reap-process.mjs` 的统一回收（Node 之下的 next-server / worker 才是真正会残留的那几层） |
| 启动页一直转圈、`log/current/shell/` 为空                                | `resolve_project_root()` 只认 Windows 入口文件 → POSIX 上恒返回空串                             | `looks_like_project_root()`：`package.json` + `scripts/dev-launcher.mjs`（编排器的唯一实现）                                                                                        |
| 启动页写「项目根未推导出来」、进度 0% 不动                               | `resolve_project_root()` 只查 `exe.parent()` 一层，而唯一入口落位让 `package.json` 在上溯三级处 | `find_project_root_from()` 逐级上溯（§1.5.2）；结果回填 `COMFYAPP_PROJECT_ROOT`，单实例与端口推导同锚                                                                               |

**sidecar 的命名判据必须两处同源**：`bundle.externalBin` 声明的是「无后缀
basename」，打包器按目标三元组找 `node-<triple>[.exe]`，打进资源后按平台补
`.exe` 后缀 / 无后缀。只改一处会得到「编译期 panic」或「编过了但运行时找不到
sidecar」两种不同形态的失败。

**POSIX 单实例为什么不是 `flock`**：锁随**文件描述符**存活，而壳要在启动早期
判定、之后长期持有——fd 被 fork 出的子进程继承或意外关闭时锁会静默失效。
改成「`run/shell-<检出哈希>.pid` 写 PID + `kill(pid, 0)` 存活探测」后判据是
**可读的**：崩了留下的锁文件被判定为陈旧并覆盖。二次启动经 `SIGUSR1` 请首实例
把窗口带到前台（Windows 侧是 `SetEvent`，同一语义两条通道）。

**安全边界**：shell 插件只在 Rust 侧使用，caps 里**不授**
`shell:allow-execute` / `shell:allow-spawn` —— 前端窗口拿不到任意命令执行能力。

实测（本机 Debian 12）：`cargo build --release --features custom-protocol`
从「复现 IMarshal 失败」变为 `Finished`（零 warning），
`cargo test --release` 4 项通过；`cargo check --target x86_64-pc-windows-msvc`
的资源校验也按 `node-x86_64-pc-windows-msvc.exe` 通过（Windows 侧命名未回归）。
回归测试：`tests/cross-platform-launcher.test.ts`、
`src/lib/process/kill-process-tree.windows.test.ts`。

**但「源码跨平台了」不等于「在哪都能编出来」**（的现场）。上面那张表修的是
**Rust 源码层**的 Windows 独占；Linux 上编 Tauri 还要**系统库**这一层：GLib 系
（`glib-2.0` / `gobject-2.0` / `gio-2.0`）、GTK 系（`gtk+-3.0` / `gdk-3.0` /
`gdk-x11-3.0`）、绘制系（`cairo` / `cairo-gobject` / `pango` / `atk` /
`gdk-pixbuf-2.0`）、webview 系（`webkit2gtk-4.1` / `javascriptcoregtk-4.1` /
`libsoup-3.0`）、总线（`dbus-1`）——
每一项都是一条 `pkg-config` 描述文件（`.pc`）。少了它们，`cargo` 退的是 **101**，
而 101 是**编译期**失败（`glib-sys` 找不到系统库），与「Rust 侧代码坏了 / 单测红了」
**同一个退码** ⇒ 光看退出码分不出真因。

⚠️ **这一层要装什么，由「编译期真会问到什么」定，不由「官方清单列了什么」定**
（的现场）。托盘（`ayatana-appindicator3-0.1`）是**运行期** `dlopen`、
不是编译期；图标（`rsvg`）依赖图里无人链接；窗口交互（`xdo`）压根不在依赖图
（`muda` 的 `libxdo` 是可选 feature）；updater 走 `rustls`、不碰 `openssl`。把这四个
当编译期前提去探 ⇒ 探针**永远报缺** ⇒ 那一格对任何碰 `src-tauri/**` 的 PR 恒红，
而 apt 装没装都对。逐项裁定见正文。

这层是**平台前提**，归**装它的那一层**管（CI 上是 workflow 的 `apt-get`，本机是
`sudo apt-get install`，清单是「每个被探的 `.pc` 由哪个 `-dev` 包提供」那张映射表），
**不归判据管** —— 判据 `sudo` 改本机是错的边界（提交一次就被 sudo 改一次机器）。
判据那一侧只做一件事：**缺前提时说人话**（探一遍、点名缺哪几个、给出安装出口），
而不是把 pkg-config 的原始噪音甩给读的人。分工与判据见规范 §11.10.4。

> ⚠️ **这一层曾经**整个**不存在，而账面全绿**：承重门禁是 （2026-11-02）从 CNB
> 自托管节点（**Windows**，走 MSVC + WebView2，不需要 glib/webkit）迁到 GA 的 Linux
> runner 的，迁移后 master 上 418 笔提交里没有一笔碰过 `src-tauri/src/` ⇒ 这一格在 GA 上
> **从来没真跑过 `cargo test`**。第一次真跑就是那一笔，当场编译失败
> （PR 判红）。**这不是「CI 坏了」，是「CI 那一格此前从没被触发过」** ——
> 潜伏缺口的标准形态：它一直在那儿，只是没人碰过那条路。

### 9.4 这个模式**仍不**解决的问题（别误当成完整跨平台支持）

- **`.ps1` 入口**：`tools/**/*.ps1` 是 Windows 的**双击/打包入口**（定位项目根、
  中文提示、拉起逻辑）。**启动编排不在这里** —— 那是 `scripts/dev-launcher.mjs`
  （§3.3），`scripts/dev-launcher.ps1` 只是它的 Windows 调用入口。因此
  「POSIX 上跑 `.ps1`」既无必要也无意义：Linux / macOS 直接 `pnpm dev` 或
  `node scripts/dev-launcher.mjs`。仍有 Windows 专属语义的是**双击交互模型**
  （资源管理器双击、启动器 exe 的 Win32 启动画面）。
  **但「跑不了 `.ps1`」不等于「这个动作在 POSIX 上没有」**：日常动作（质量门禁 /
  只跑测试 / 生成文档 / 端口自检 / `.env` 引导 / 建库）都有 `.mjs` 等价实现与
  `pnpm` 脚本，见 §9.5 的对照表 —— 那张表由
  `scripts/gates/check-ps1-consistency.mjs` 守着，缺一侧会在提交时被拦下。
  真正仍无 POSIX 等价的只有下面几条（**它们是入口形态问题，不是逻辑问题**）。
- **comfy-cli 的 venv**：由 `scripts/devtools/setup-comfy-cli-venv.ps1` 建
  （Windows 侧），Linux / macOS 上需手工准备；解释器发现与进程探测本身
  已支持 POSIX 布局（§9.1）。这是**仍待补的缺口**（该脚本尚未跨平台化），
  不是「设计上不需要」。现已立案跟踪：**** —— 那里记着两件本条一句话装不下的事：
  ① 这一族的失效形态是**静默的**（`scripts/gates/check-ps1-consistency.mjs` 只判「对照表里登记过的
  每一行必须两侧都有」，未登记的单侧动作结构上看不见，所以这条缺口从没自己冒出来过）；
  ② 那份 `.ps1` 同时是本仓**Python 解释器下限的权威源**（`tests/ci-env-probe.test.ts` 读它的
  源码取值），跨平台化时版本下限只能有一处定义。
- **打包类入口**（`tools/build/**`）与 **本机固定目录的 Registry**
  （`tools/shadcn-registry/start-shadcn-registry.ps1`）：前者靠 Rust / PyInstaller 工具链且面向
  Windows 分发，POSIX 上按 §7 的等价 `pnpm tauri build` 等命令直接跑；后者指向
  开发机上一个固定路径，没有可移植的语义。
- **「保活」模式的 POSIX 语义**：`src/lib/process/process-launch.ts` 的 keepAlive
  分支在 POSIX 上未经真机回归（Windows 侧走 `powershell Start-Process` 中介）。
- **e2e（Playwright）**：需要浏览器与显示环境；无头容器里需自行准备。
- **双击入口**：POSIX 没有「双击 `.ps1`」这种交互模型，Linux / macOS 侧的入口
  是 `pnpm` 脚本与 `scripts/dev-launcher.mjs`（README「快速上手」已按平台分列）。

### 9.5 跨平台动作对照表（`.ps1` 与 `.mjs` 不许分叉，机器强制）

§9.4 说明了 `.ps1` 入口「在 POSIX 上跑」既无必要也无意义——但这件事有个必须
堵住的副作用：**同一个动作在两侧各有一份实现**，而「记得同步另一侧」全靠自觉。
启动编排已经栽过一次（Windows 一条 `.ps1` 链、POSIX 一条 `.mjs` 链，各自演进，
最终 Windows 侧的端口口径、端口占用回收、就绪等待与收尾命名四项都与 POSIX 侧
不同，见 §3.3）。因此其余动作一律**照着同一个形态办**：跨平台逻辑只有一份 `.mjs`，
`.ps1` 是它的 Windows 调用入口；有 `.ps1` 而无 `.mjs` 的动作则改写为「`.ps1` 调
`.mjs`」，`.ps1` 只留「定位 → 转交 → 透传退出码 / 收尾」。

**对照表**（新增动作两处都要加：这里 + `package.json` 的一条脚本）

<!-- cross-platform-pairs -->

| 目的                                                                                                                                      | Windows 双击入口                                                                                        | 跨平台入口（Linux / macOS / CI）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 清掉 pnpm 虚拟 store 的残留条目（`pnpm store prune` 管不到）                                                                              | `scripts/gates/quality-gate.ps1`（暂无 Windows 双击入口：它是开发者命令，`pnpm deps:prune` 在两侧同形） | `scripts/devtools/prune-virtual-store.mjs`（`pnpm deps:prune`，先 `--dry-run` 看清单；权威源是 `pnpm-lock.yaml` 的 `packages` 段）                                                                                                                                                                                                                                                                                                                                                                                           |
| 启动开发环境（完整编排）                                                                                                                  | `scripts/dev-launcher.ps1`                                                                              | `scripts/dev-launcher.mjs`（`pnpm dev`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 质量门禁（typecheck / lint / test）                                                                                                       | `scripts/gates/quality-gate.ps1`                                                                        | `scripts/gates/quality-gate.mjs`（`pnpm check:all`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 只跑测试（排除基线失败 / `-Full`）                                                                                                        | `scripts/affected-tests/run-tests.ps1`                                                                  | `scripts/affected-tests/run-tests.mjs`（`pnpm test:file` / `pnpm test:full`）                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 生成原文文档（doc:check + doc:render）                                                                                                    | `scripts/docs/generate-docs.ps1`                                                                        | `scripts/docs/generate-docs.mjs`（`pnpm doc:gen`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 重生成 API 文档（TypeDoc → `docs/api/**`，按产物判成败）                                                                                  | `tools/docs/generate-api-docs.ps1`                                                                      | `scripts/docs/generate-api-docs.mjs`（`pnpm run docs`；跑 + 验 + 重试的唯一实现 `scripts/docs/typedoc-run.mjs`，`scripts/gates/check-docs-api.cjs` 用的是同一份）                                                                                                                                                                                                                                                                                                                                                            |
| 端口推导跨语言自检                                                                                                                        | `scripts/gates/check-app-port-vectors.ps1`                                                              | `scripts/gates/check-app-port-vectors.cjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 生成 / 补齐 `.env`                                                                                                                        | `scripts/devtools/prepare-local-run.ps1`（第 4 步）                                                     | `scripts/devtools/env-init.mjs`（`pnpm env:init`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 存储根初始化 / 一次性迁移（FR-TM-06）                                                                                                     | `scripts/devtools/storage-root.ps1`（薄壳 → 调用 .mjs）                                                 | `scripts/devtools/storage-root.mjs`（`pnpm storage:init <目录>` / `pnpm storage:migrate --root <新根> [--from <旧根>]`；迁移 copy → 校验 → 原子切配置 → 旧根只读）                                                                                                                                                                                                                                                                                                                                                           |
| 建库（Drizzle 表结构同步）                                                                                                                | `scripts/devtools/prepare-local-run.ps1`（前置）/ 编排器预检                                            | `scripts/db/db-push.mjs`（`pnpm db:push`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| comfy-cli 的 Python venv（建 、 升级 、 节流， 前只有 Windows 侧）                                                                        | `scripts/devtools/setup-comfy-cli-venv.ps1`（薄壳 → 调用 .mjs）                                         | `scripts/devtools/setup-comfy-cli-venv.mjs`（`pnpm setup:comfy-cli-venv`；解释器下限唯一定义在 `scripts/ci/ci-env-probe.mjs` 的 `PYTHON_MIN_VERSION`）                                                                                                                                                                                                                                                                                                                                                                       |
| 节点镜像的操作计划（造镜像 / 装进宿主机 / 钉身份，装机提速）                                                                              | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并给出读数）                                      | `scripts/ci/ci-image-plan.mjs`（`pnpm ci:image-plan`，契约测试 `tests/ci-image-plan.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm` 可用性自检与修复（工具链门禁的独立入口）                                                                                           | `scripts/devtools/prepare-local-run.ps1`（第 2/3 步）                                                   | `scripts/gates/check-pnpm-available.mjs`（`pnpm check:toolchain`）                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/lib` 的 Node-only 声明与可达性（规范 §18.4）                                                                                         | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/scan/lib-node-only-scan.mjs`（`node scripts/gates/scan/lib-node-only-scan.mjs`，契约测试 `tests/lib-node-only-declarations.test.ts`）                                                                                                                                                                                                                                                                                                                                                                         |
| UI 基元复用棘轮（规范 16 §16.2.3）                                                                                                        | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-ui-primitives.cjs`（`pnpm ui:primitives`，契约测试 `tests/check-ui-primitives.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                |
| 浮层层级刻度棘轮（规范 16 §16.2.5）                                                                                                       | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-overlay-z.cjs`（`pnpm ui:overlay-z`，契约测试 `tests/check-overlay-z.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                         |
| oxfmt 格式棘轮（规范 §13.5 、 第 9 项；执行者 2026-10 起在平台侧，§13.5.1.1）                                                             | `scripts/gates/quality-gate.ps1`（`-Mode format`）/ 平台侧 `.cnb.yml` 的「oxfmt 格式」                  | `scripts/gates/check-format.cjs`（`pnpm format:ratchet`，契约测试 `tests/check-format.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 格式化提交与行为改动分离（规范 §13.5）                                                                                                    | `scripts/gates/quality-gate.ps1`（`-Mode format`）                                                      | `scripts/gates/check-reformat-only.cjs`（`pnpm format:reformat-guard`，契约测试 `tests/check-reformat-only.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                        |
| 已清零 oxlint 规则集防回潮（台账 ，规范 §13.5.32）                                                                                        | `scripts/gates/quality-gate.ps1`（`-Mode oxlintZeroRules`）                                             | `scripts/gates/check-oxlint-zero-rules.mjs`（`pnpm check:oxlint-zero-rules`，契约测试 `tests/check-oxlint-zero-rules.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                              |
| 依赖漏洞扫描棘轮（规范 §13.5）                                                                                                            | `scripts/gates/quality-gate.ps1`（`-Mode dependencyAudit`）                                             | `scripts/gates/check-dependency-audit.mjs`（`node scripts/gates/check-dependency-audit.mjs`，契约测试 `tests/dependency-audit.test.ts`；刻意**不**进 pre-commit —— 它是网络请求）                                                                                                                                                                                                                                                                                                                                            |
| `src/lib` 的零消费值导出硬闸（规范 §12.16）                                                                                               | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-dead-exports.cjs`（`node scripts/gates/check-dead-exports.cjs`，契约测试 `tests/check-dead-exports.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                           |
| 未使用依赖 / src 未引用文件 / 幽灵依赖只读盘点（knip；不判红、不自动删除；与零消费导出互补）                                              | 暂无 Windows 双击入口：它是按需档，`pnpm deps:unused` 在两侧同形                                        | `knip`（`pnpm deps:unused` 或 `pnpm check:all --mode depsUnused`，配置 `knip.json`，契约测试 `tests/deps-unused.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                   |
| pnpm 可执行形态的唯一出口（规范 §2.1.1 / §2.1.7）                                                                                         | `scripts/devtools/prepare-local-run.ps1`（第 2/3 步经它）                                               | `scripts/launcher-core/shell.mjs`（`pnpmInvocation` / `runPnpmSync`，契约测试 `tests/dev-launcher-toolchain-gate.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                  |
| 依赖表结构自愈（Drizzle push 失败后补列 / 补索引）                                                                                        | `scripts/dev-launcher.ps1`（schema 同步阶段）                                                           | `scripts/db/heal-db.cjs`（被启动链路的 schema 同步阶段调用）                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 「现在能不能安全地 `pnpm install`」—— 原生模块锁定前置检查（AGENTS 硬规则 9）                                                             | `scripts/devtools/sync-lint.ps1`（装之前的前置检查那一步）                                              | `scripts/devtools/deps-install-guard.mjs`（`pnpm deps:guard`，契约测试 `tests/dev-launcher-dependency-sync.test.ts`；判据本体见 §3.2 的 `runningAppInstances`）                                                                                                                                                                                                                                                                                                                                                              |
| 组装免安装版（解压即用的 portable zip）                                                                                                   | `tools/build/package-portable.ps1`（薄入口 → `tools/scripts/package-portable.ps1`）                     | `scripts/build/package-desktop-portable.mjs`（`pnpm package:portable`；与 `pnpm tauri build` 同一份载荷，规范 §7.7）                                                                                                                                                                                                                                                                                                                                                                                                         |
| 清理 Rust 构建产物 `src-tauri/target`（磁盘吃紧 、 定期保养）                                                                             | `tools/build/clean-target.ps1`（薄入口 → `tools/scripts/clean-target.ps1`）                             | `scripts/build/target-prune.mjs`（`pnpm target:prune`；默认只清各 profile 的 `incremental/`，`--release` 清 release 整棵、`--all` = `cargo clean` 全量重编、`--dry-run` 只列清单；「磁盘不足 os error 112」的出口见 §5 排障手册）                                                                                                                                                                                                                                                                                            |
| 从 CNB 站内每日成品获取纯壳并补齐本地快捷方式                                                                                             | `tools/start/fetch-daily-shell.ps1`                                                                     | `scripts/devtools/fetch-daily-shell.mjs`（`pnpm fetch:daily-shell`；下载 nightly `ComfyAPP-shell.exe` → `src-tauri/target/release/{{shell.app.exe}}`，缺快捷方式时补根目录 `Comfy APP.lnk`）                                                                                                                                                                                                                                                                                                                                 |
| 截「改后真实运行」界面（UI 改动交付截图、 规范 §13.12）                                                                                   | `tools/start/take-screenshot.ps1`                                                                       | `scripts/devtools/screenshot.mjs`（`pnpm screenshot [路由]`；起应用 → 无头 chromium → 明暗两态各一张 → 落 `log/screenshots/`，用法见 `docs/guides/ui-screenshot.md`）                                                                                                                                                                                                                                                                                                                                                        |
| 录一段页面 / 操作的性能 trace（性能取证）                                                                                                 | `tools/start/perf-trace.ps1`                                                                            | `scripts/devtools/perf-trace.mjs`（`pnpm perf:trace [路由]`；起应用 → 无头 chromium → DevTools Tracing（主线程任务 + CPU 采样）→ 按次命名落 `log/profiles/`，用法与「怎么读」见 `docs/guides/perf-trace.md`）                                                                                                                                                                                                                                                                                                                |
| 桌包 standalone 运行（不经编排器的内嵌 server 与宿主）                                                                                    | `src-tauri\target\release\{{shell.app.exe}}`（双击，壳自己起入口）/ `tools/start/start-desktop.ps1`     | `scripts/standalone-runtime.mjs`（由壳经 Node sidecar 起；桌包默认 host，显式 `COMFY_EXECUTOR=inline` 回退；它拉起宿主监督者 `scripts/launcher-core/executor-host-supervisor.mjs`，宿主退出即重启。刻意**不**挂 `pnpm` 脚本——它不是开发者命令，是一种运行形态）                                                                                                                                                                                                                                                              |
| 接上提交门槛（`core.hooksPath=.githooks`）                                                                                                | `scripts/devtools/prepare-local-run.ps1`（由 `pnpm install` 的 postinstall 触发）                       | `scripts/install-git-hooks.mjs`（`node scripts/install-git-hooks.mjs`；postinstall 逐字调用它，契约测试 `tests/postinstall-cross-platform.test.ts`）                                                                                                                                                                                                                                                                                                                                                                         |
| 组件工作台 Storybook（开发期预览）                                                                                                        | `tools/start/storybook.ps1`                                                                             | `scripts/devtools/storybook.mjs`（`pnpm storybook` / `pnpm storybook:build`；契约测试 `tests/storybook-config.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                     |
| 故事枚举来源 + 组件覆盖率门禁（cva 返回值 / 漏档 / 覆盖率棘轮）                                                                           | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/devtools/storybook-check.mjs`（`node scripts/devtools/storybook-check.mjs`，契约测试 `tests/storybook-check-script.test.ts`、`tests/storybook-component-coverage.test.ts`）                                                                                                                                                                                                                                                                                                                                         |
| 全量 E2E（跑绿即记新鲜度账，规范 §11.8）                                                                                                  | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：它是按需档，`pnpm test:e2e` 在两侧同形）           | `scripts/e2e/e2e-run.mjs`（`pnpm test:e2e` / `node scripts/e2e/e2e-run.mjs`，契约测试 `tests/e2e-run.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                              |
| 全量单测 + 覆盖率（跑绿即记「改了就当天跑」账，规范 §11.8 / §13.5.4）                                                                     | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：它是按需档，`pnpm run test:coverage` 在两侧同形）  | `scripts/affected-tests/full-suite-run.mjs`（`pnpm run test:coverage:tracked` / `node scripts/affected-tests/full-suite-run.mjs`，契约测试 `tests/daily-tracks.test.ts`）                                                                                                                                                                                                                                                                                                                                                    |
| 产物级护栏（build + 剥私有输入 + 数产物 + 冒烟，跑绿即记同一份账）                                                                        | `scripts/gates/quality-gate.ps1`（暂无 Windows 入口：`pnpm run build` 在两侧同形）                      | `scripts/build/artifact-run.mjs`（`pnpm run build:tracked` / `node scripts/build/artifact-run.mjs`，契约测试 `tests/daily-tracks.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                  |
| 产品版本号三处同步（D7，规范 §7.1.1）                                                                                                     | `scripts/devtools/prepare-local-run.ps1`（跑门禁链时一并执行）                                          | `scripts/gates/check-app-version.cjs`（`pnpm check:app-version`，契约测试 `tests/check-app-version.test.ts`）                                                                                                                                                                                                                                                                                                                                                                                                                |
| 开发盘（ReFS / Dev Drive）红利探测与调优（实测能力 + 动作矩阵）                                                                           | `tools/start/tune-dev-drive.ps1`                                                                        | `scripts/dev-drive/dev-drive-tune.mjs`（`pnpm dev:drive`；探测 `scripts/dev-drive/dev-drive-probe.mjs`；实测 `scripts/dev-drive/dev-drive-bench.mjs`；判据 `scripts/dev-drive/dev-drive-levers.mjs`；契约测试 `tests/dev-drive-tune.test.ts` 与 `tests/dev-drive-bench.test.ts`；指南 `docs/guides/dev-drive-refs.md`）                                                                                                                                                                                                      |
| 建立本地代码索引（codegraph 、 zvec-grep，供 MCP 语义检索；未建时语义查询返回空）                                                         | `tools/start/agent-index.ps1`（双击无参默认 `--init`）                                                  | `scripts/platform/agent-index.mjs`（`pnpm agent:index [--init]`；只读体检 `pnpm agent:index`；索引目录 `.codegraph/`、`.zvec-grep/` 为本机缓存）                                                                                                                                                                                                                                                                                                                                                                             |
| 看钩子 / 复算的耗时账（人读版：pre-commit D0 逐次逐步、push 前合并前复算逐格中位数；账本在 `.tmp、timing、*.jsonl`）                      | `tools/start/view-timing.ps1`（`-Target precommit\|premerge` 选一份，其余参数透传）                     | `scripts/gates/precommit-timing.mjs` / `scripts/gates/premerge-timing.mjs`（`pnpm timing:view` 两份按序各出一张表；单独跑 `node scripts/gates/<名>.mjs`，`--last N` 下钻、`--json` 出机器读数）                                                                                                                                                                                                                                                                                                                              |
| 开发期环境健康的汇总读数（十项三态：工具链 、 依赖与原生件 、 `.env` 、 库与迁移账本 、 hooks 、 检索 MCP 、 python-venv 、 `.mcp.json`） | `tools/start/doctor.ps1`（`-Fix` 做三件幂等的事）                                                       | `scripts/doctor/doctor.mjs`（`pnpm doctor:env [--fix] [--json]`；`pnpm run doctor` 为兼容别名，裸 `pnpm doctor` 是 pnpm 内建诊断；**读数不是判据**，不进 pre-commit；`--fix` 一次也不跑 `pnpm install`，硬规则 9）                                                                                                                                                                                                                                                                                                           |
| `.env` 预检的独立入口（此前只有 `scripts、dev.mjs` 、 `scripts、start.mjs` 内部 import 启动前预检，没有 pnpm 名字）                       | `tools/start/doctor.ps1`（本项不进双击链路；双击 doctor 会一并念出它的读数）                            | `scripts/devtools/env-preflight-cli.mjs`（`pnpm env:preflight [--json]`；判据仍是 `scripts/devtools/env-preflight.mjs` 的 `checkEnvFile`，本入口只透传三态）                                                                                                                                                                                                                                                                                                                                                                 |
| 逐界面设计审计（按屏读数 + §3.16.2 评审项候选）                                                                                           | `scripts/gates/screen-audit.ps1`（薄入口：定位项目根 → 转交 → 透传退出码；编排不在 .ps1 里）            | `scripts/gates/screen-audit.cjs`（`pnpm design:audit`；三层：入口编排 + 探针声明层 `scripts/gates/screen-audit-probes.cjs` + 机器事实层 `scripts/gates/screen-audit-facts.cjs`；清单派生件 `scripts/gates/screen-inventory.cjs`；契约测试 `tests/screen-audit.test.ts`；口径见 `docs/standards/03` §3.16.4）                                                                                                                                                                                                                 |
| 逐界面设计审计 · 渲染态层（真浏览器里量：axe 逐屏 、 Tab 焦点环 、 真截断 、 实测命中区 、 明暗截图）                                     | `scripts/gates/screen-render.ps1`（薄入口：定位项目根 → 转交 → 透传退出码；编排不在 .ps1 里）           | `scripts/devtools/screen-render.mjs`（`pnpm design:audit:render`；五层：入口编排 + 到达层 `scripts/devtools/screen-render-nav.mjs` + 页内探针 `scripts/devtools/screen-render-probes.mjs` + 派生函数 `scripts/devtools/screen-render-derive.mjs` + 人读报告 `scripts/devtools/screen-render-report.mjs`；界面清单与静态层同一份 `scripts/gates/screen-inventory.cjs`；契约测试 `tests/screen-render.test.ts`、`tests/screen-render-page.test.ts`；读数与截图落本机 `log/design-audit/`；口径见 `docs/standards/03` §3.16.4） |
| 独立工具台（不进主应用：按分组列出 `tools、**、*.ps1` 与精选 `pnpm` 脚本、显示文件头注释、点选运行并实时看输出、 双击入口）               | `tools/start/toolbox.ps1`（双击 → `pnpm toolbox --open`：启动服务并自动用系统默认浏览器打开）           | `tools/toolbox/entry.mjs`（`pnpm toolbox [--port <n>] [--open]` 的跨平台入口：装 tsx 钩子后加载 `tools/toolbox/server.ts`；参数解析 `tools/toolbox/args.ts`、目录解析 `tools/toolbox/catalog.ts`、静态页 `tools/toolbox/public/`；只绑回环地址、运行请求只收工具 id；指南 `docs/guide-toolbox.md`，契约测试 `tests/toolbox-catalog.test.ts`、`tests/toolbox-entry.test.ts`）                                                                                                                                                 |

| Turbopack dev 持久缓存回滚循环的频率上报（观察期：本单评论即频率账，报告过多再回退默认值） | 暂无 Windows 双击入口：按需档，`pnpm dev:cache:report` 在两侧同形 | 采集平台 / Node / Next / 分支 / HEAD / 缓存档 / 最近 nextjs 日志尾部 → 默认落 `.tmp/dev-cache-report.md`，`--post` 经 `pnpm ship --comment` 评论到；契约测试 `tests/report-dev-cache.test.ts`；口径见 §1.8.2 |

**为什么 `.mjs` 里不写中文**：门禁/构建期模块会经 Next 的 `next-code-frame` 渲染，
而它按**字节**切串——高亮区间端点落在多字节字符内部时 Rust 侧直接 panic、整个
`next build` 被带走（AGENTS 硬规则 15 / §5）。因此 `scripts/*.mjs` 的错误文案用
`[ERROR] …` 的英文短句，中文提示放在 `.ps1` 入口与文档里。

**门禁**：`scripts/gates/check-ps1-consistency.mjs`（挂在 `.githooks/pre-commit`，规范 §12.8 的
提交防线）核三件事：

1. 本表登记的每个脚本**真实存在**（表被删空、或登记了不存在的路径 → 失败）；
2. **会「静默失效」的清单不许各写一份**：`KNOWN_FAILED_FILES`（已知基线失败）
   只能定义在 `scripts/gates/quality-gate-shared.mjs`，两侧的 `.ps1` 只能是**读取**它。
   此前它定义在 `quality-gate.ps1` 里、由 `run-tests.ps1` 正则解析 `.ps1` 源码
   —— 那等于把另一门语言的源码当数据源，改一次写法就静默返回空数组，而
   「排除项悄悄为空」看起来就像「本来就没有基线失败」（红/绿不再可归因）。
3. **入口清单不许只有「文档承诺」**：`README.md` 的「双击入口速查」
   与「同一件事在 Linux / macOS / CI 上怎么写」两张表，加上 `tools/README.md` 的
   全目录视图，是入口 discoverability 的**唯一落点** —— R9 的注释把它明写在案
   （「根入口的 discoverability 由 README 的入口清单承担，不靠铺在根目录第一眼看见」），
   而这条承诺此前**一个字都没有判据**。三种失效形态都不报错：

   | 失效形态                                           | 现场                                                           |
   | -------------------------------------------------- | -------------------------------------------------------------- |
   | 入口改名 / 搬目录，表里留着旧路径                  | 用户照着双击才发现那里什么都没有                               |
   | 跨平台表的 `pnpm xxx` 在 `package.json` 里已不存在 | 读起来像一条能跑的命令，直到有人真去跑                         |
   | 新入口默默可用而没人知道它存在                     | 与 R9 否掉「铺在根目录第一眼看见」之后所依赖的那条承诺正好相反 |

   判据是**三向对齐**：README 两张表里每个 `.ps1` 路径真实存在（通配形态要求真的命中脚本）、
   跨平台表的每条 `pnpm` 命令是真实的 `package.json` 脚本、`tools/**` 下每个双击入口
   至少出现在两份清单之一（README 那张表刻意只收**日常动作**，构建 / Registry / Studio
   那几类由 `tools/README.md` 承担，**两份都收不到**才违规）——说不出来就写进脚本里的
   `ENTRY_LIST_EXEMPT` 逐条给理由（它同样核「指向的文件存在」与「已经登记过了却还留着」）。
   判据上线时当场抓到一处真漏档：`tools/start/Create-AppShortcut.ps1` 两份清单都没有，
   即「能用但没人知道它存在」。

回归测试见 `tests/ps1-consistency.test.ts`（四个半段各有一条反向变异用例）。

### 9.6 注释语言与「纯 ASCII 模块」白名单（机器强制）

**判据一句话**：注释一律中文；**只有「会被 `next-code-frame` 渲染到」的构建期模块**
例外（英文注释并保持纯 ASCII），其余地方写英文注释即违规。
执行者 = `scripts/gates/check-comment-language.cjs`（硬闸）。

**为什么需要例外**：§5 那条 Rust panic 的根因是 **Next 的 code frame 按字节偏移切串**，
高亮区间端点落在多字节字符内部时直接 panic，整个 `next build` 被一个与业务无关的
错误带走（触发是**偏移敏感**的，同一文件删掉中文能过、换个长度的中文又能复现）。
所以「注释一律中文」这条规则在构建期模块图上**不能一刀切** —— 一刀切下去的表现是
「文档要求中文、构建偶尔随机崩」，而下一个人只会看到那个 panic。

因此规则拆成两半，口径各自唯一：

| 位置                                                                   | 注释语言 | 判据                                                      |
| ---------------------------------------------------------------------- | -------- | --------------------------------------------------------- |
| 常规模块（业务 / 测试 / 脚本 / 文档）                                  | **中文** | 规范 12 §12.4.6 的 ASCII 比例棘轮（只许降不许升）         |
| 「纯 ASCII 模块」：会被 `next-code-frame` 渲染到的构建期模块图上的模块 | 英文     | 文件头一条说明注明原因；白名单登记在 `reference-facts.md` |

**名单只有登记处那一份，本文不抄**（抄一份表 = 留一条会过期的第二条账：`pnpm doc:check`
解析的是 `docs/reference-facts.md` 的 `comment.language.asciiOnly` 那一行，
**不会**去比对别处正文里手抄的名单——所以手抄那份漂开了没有任何判据会响）。
源码见 `scripts/docs/doc-facts.cjs` 的 FACTS；同一行由 `scripts/gates/check-comment-language.cjs`
反向解析当豁免集，规范 12 §12.4.6 的判据读同一结果。入选的唯一理由还是那句：
**会被 `next-code-frame` 渲染到**——构建期被加载、且报错现场就在自己的调用点上；
说不出这句话就留在中文侧。

**另有第二类豁免：工具指示注释**（规范 12 §12.4.6 的表里同款）。行首即
`@vitest-environment` / `@ts-ignore` / `@ts-expect-error` / `eslint-disable*` /
`@jsx*` 的行不参与统计 —— 它们不是给人读的注释，而是工具按**字面量**解析的指令：
改成中文不是报错，而是**静默失效**（用例悄悄跑回默认环境、类型豁免悄悄失效）。
判据只认「行首就是该指令」，避免把「解释某个指令」的正常中文注释一起放行。

**自查入口（跨平台）**：`pnpm exec vitest run tests/comment-language.test.ts`。
**排查手法**：真要给名单里的文件加中文注释时，先在浏览器里打开
`settings` 页触发一次编译错误看 code frame 是否渲染它 —— 渲染不到就别加，
不确定就别加（名单短到能一眼看完，加错一个的代价是构建偶发崩）。
