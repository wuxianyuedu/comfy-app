# 文档引用事实登记表（单一事实映射）

> 本文将「文档里散落的具体值」收敛为一份**稳定映射**：每个值用一个语义化
> 占位符表示，并声明它的**权威定义文件**与**提取规则**。
>
> **关键设计**：本登记表**不存值本身**——真实值由校验脚本
> `scripts/gates/check-doc-references.cjs` 在运行 `pnpm doc:check` 时**直接从权威源
> 动态提取**。源码 / 配置才是唯一事实，本表只声明「某占位符代表哪一种值、去哪
> 个文件读」，因此不存在「登记表抄错值」的第二事实问题。改源码 → 跑
> `pnpm doc:check` → 文档里未同步的占位符会立刻报错。

---

## 1. 值类引用（端口 / 地址 / 可执行文件名）

> 这一类是文档里最容易过期、跨文档复用的**值**。分两种处理方式：
>
> - **占位符类**（`shell.*`）：文档里用占位符 `{{...}}` 替代裸值，脚本发现裸值即报错。
> - **直观值核对类**（`dev.*` 端口/地址）：文档保留 `localhost:3100` 这种直观形态
>   （可读性最佳），脚本从权威源提取当前值，发现文档值与权威不符即报错。
>   `key` 是语义标识；`placeholder` 是占位符文本（占位符类才有）；`source` 是权威定义文件；`extract` 是脚本读取真实值的方式。

### 1.1 开发端口与地址（直观值核对类，保留 `localhost:<端口>` 原文）

> **端口事实按链路拆成两条**（ISSUE #489 的根因）：应用端口不是单一常量，
> 两条链路的取值来源不同、也**经常不相等**——把它们压成一条「主端口」事实，
> 校验就失去意义（用静态值当 oracle 去核对 `pnpm dev` 语境的文档，怎么算都「一致」）。
>
> | 链路                                                                                     | 谁在监听                                                                       | 端口来源                                                                                        | 文档里的正确形态                                             |
> | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
> | **解析链**：`pnpm dev` / `pnpm start` / `pnpm tauri dev`（beforeDevCommand）/ Playwright | `node scripts/dev.mjs` → `next dev -p`                                         | `.env` 的 `COMFYAPP_PORT` → **按检出路径推导 3200~3999** → 兜底 3100（`scripts/app-port.mjs`）  | 路径推导值（本检出固定，换机器会变），或写「解析值」不给数字 |
> | **静态链**：Windows 双击链路（`app.exe` / `dev-launcher.ps1` / Rust 壳）                 | 挂在上面的解析链上，端口由壳 / 编排器注入 `COMFYAPP_PORT` / `COMFYAPP_DEV_URL` | `src-tauri/tauri.conf.json` 的 `build.devUrl`（**编译期内嵌的兜底值**，正常启动时被注入值覆盖） | `localhost:3100`（兜底值语境）                               |
>
> 所以：**描述 `pnpm dev` 语境的文档必须写解析链端口**（`dev.port.derived`）；
> `localhost:3100` 只在「启动器 / 壳 / 异常兜底」的上下文里才是正确形态。
> `checkVerify` 对二者做互斥核对——某篇文档写了该链路的地址，就必须包含对应 oracle 的值。

| key                 | 文档形态（保留直观值）                  | meaning（可读语义）                                                   | source（权威定义文件）                                                                 | extract                                                                                                                                                                                                                                                                                         |
| ------------------- | --------------------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev.host`          | `localhost` / `127.0.0.1`               | dev server 监听主机                                                   | `src-tauri/tauri.conf.json` 的 `build.devUrl`；`scripts/dev-launcher.ps1` 的 `-H` 参数 | 从 `devUrl` 的 host 段提取；核对 `dev-launcher.ps1` 用 `127.0.0.1`                                                                                                                                                                                                                              |
| `dev.port`          | `:3100`                                 | **静态链**端口：`tauri.conf.json` 的编译期兜底 `devUrl`               | `src-tauri/tauri.conf.json` 的 `build.devUrl`；`scripts/dev-launcher.ps1` 的 `-p` 兜底 | 从 `devUrl` 的 port 段提取；`.env.example` 里**未注释**的 `COMFYAPP_PORT` 若存在则交叉核对（注释行是「示例」，不参与）                                                                                                                                                                          |
| `dev.port.derived`  | `:3311`（某检出上的推导值示例）         | **解析链**端口：`pnpm dev` / `pnpm start` / Playwright 实际监听的端口 | `scripts/app-port.mjs`（唯一事实源，另有 PowerShell / Python / Rust 三侧同型实现）     | `resolveAppPort(<仓库根>)`——直接复用 Node 侧实现，不在校验脚本里重写算法（第五份实现必然是漂移源）。取值优先级**四侧逐条对齐**（环境变量 `COMFYAPP_PORT` → 检出 `.env` → 路径推导）；Rust 壳侧的唯一出口是 `single_instance::resolve_app_port_for_root()`，`.env` 必须对它可见（见规范 §1.1.1） |
| `dev.port.fallback` | `:3312` `:3313`（= 解析链端口 +1 / +2） | 解析链端口被占时的回落候选                                            | `scripts/dev-launcher.ps1` 的 `$scanPorts = appPort/+1/+2`                             | 由解析链端口推导；Windows 启动器按此顺序试听                                                                                                                                                                                                                                                    |

### 1.2 唯一的启动入口（Rust 壳 exe）

> **只有一个 exe**：Python 启动器（`start-tauri*.exe`）与它的 `LAUNCHER_NAME`
> 打包链已随「只在 exe 上做编排」那次收口整体移除 —— 双击 `app.exe` 就是完整的启动形态，
> 编排（起 dev server / 端口 / 缓存 / 回收）由壳自己承担
> （`src-tauri/src/shell_launch.rs`）。

### 1.3 Rust 壳目标文件（**不再走占位符**）

壳 exe 名 `app.exe` 与启动页文件名 `splash.html` 是普通说明文字，文档里**直接写真实值**：
它们由 cargo / tauri 目标名（crate 名 `app`）与 `src-tauri/src/lib.rs` 的
`create_splash_window` 字面量决定，极少变动；为它们保留占位符只会让读者看到 `{{…}}`
却看不出值（占位符只留给版本号 / 端口这类高风险事实）。壳在哪的唯一判据仍是
`scripts/launcher-core/shell-ops.mjs` 的 `defaultShellExe()`（主文件只是同名薄包装）。

### 1.4 独立单值端口（非 dev 端口族）

> 与 dev 端口的「端口族 + 语义清晰」不同，这类端口是**独立语义**，文档里用语义化占位符
> 替代裸值（与 `shell.*` 类一致），doc:render 替换成真实值。
>
> **MCP 端口约束**：MCP HTTP 服务与 dev server 分属不同用途，端口族必须**避开 dev 回落族**
> （`[COMFYAPP_PORT, +1, +2]`；端口缺省时由检出路径推导，故「默认族」不是固定的 `3100/3101/3102`
> ——那只是兜底），否则脚本（如 `scripts/devtools/sync-lint.ps1` 的
> 端口监听检测、doc:check 的 dev 端口族核对）会把 MCP 监听误判成 dev server 实例。因此 MCP
> 端口经 `scripts/app-port.mjs` 的 `resolveMcpHttpPort` 按检出路径推导到 `MCP_HTTP_PORT_BASE`
> 起的独立区间，可由环境变量 `MCP_HTTP_PORT` 覆盖；基址只在 `scripts/app-port.mjs` 定义一次。
>
> **同号与范围限定**：MCP 端口族已避开 dev 回落族，ComfyUI 生态端口 `8188` 非本项目
> 单一事实。为明确语义并避免跨文档误判，这二者均用占位符并经 **`onlyDocs` 限定**——仅在该
> 事实声明的文档组内校验，不影响其它文档。`docs/standards/Comfy-APP-T3-项目开发规范.md` 的
> 「开发端口」行是**同一值的第二引用点**，经 `otherDocs` 并入同一事实（而非把它挪出校验范围），
> 故 `comfyui.port` 的校验范围为 `onlyDocs ∪ otherDocs`。

| key             | placeholder         | meaning（可读语义）               | source（权威定义文件）                                  | extract                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------- | ------------------- | --------------------------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `registry.port` | `{{registry.port}}` | shadcn 本地团队 Registry 服务端口 | `tools/scripts/start-shadcn-registry.ps1` 的 `$Port`    | 读 `$Port` 值（`3874`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `mcp.http.port` | `{{mcp.http.port}}` | Workshop MCP HTTP 服务端口        | `scripts/app-port.mjs` 的 `MCP_HTTP_PORT_BASE` 默认基址 | 读 `MCP_HTTP_PORT_BASE` 的默认基址；仅 `docs/workshop-mcp.md` 校验                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `app.version`   | `{{app.version}}`   | 产品版本号（D7）                  | `package.json` 的 `version`                             | 读 `package.json` 的 `version`；**另两处**（`src-tauri/tauri.conf.json` / `src-tauri/Cargo.toml` 的 `[package]`）由 `scripts/gates/check-app-version.cjs` 守着与它逐字相等（规范 launch-and-build §7.1.1）。本行管的是**第四种抄法**：在文档里再写一遍具体版本号 —— 那会在下一次升版本时静默过期。校验范围刻意只在「引用产品版本」的两篇（`PRODUCTION-GAPS.md` / 主规范），不放开全量：被扫描文档里允许出现**别的**版本号（依赖 / Node / Rust），判「提到 `0.1.0` 就红」会误报一片                               |
| `comfyui.port`  | `{{comfyui.port}}`  | ComfyUI 默认监听端口              | `src/lib/endpoints.ts` 的 `COMFYUI_DEFAULT_PORT` 常量   | 读常量的值（`8188`）；校验范围 = `onlyDocs`（`docs/workshop-mcp.md`）+ `otherDocs`（主规范「开发端口」行）。**权威源换过两次**：#536 P3 之前这个端口散落在 5 个文件里（`client.ts` 只是其中一处），先收敛成 `app-settings.ts` 的常量；#534 P1 再把**定义**搬到零依赖的 `endpoints.ts`（设置页视图也要读它，而 `app-settings.ts` 顶层 `import fs`，浏览器图一 import 就整页 500），`app-settings.ts` 只再导出同名。因此提取规则指向 `endpoints.ts` 的定义处（迁移原因与门禁见规范 launch-and-build §9.2 第 5 条） |

### 1.4.1 团队 shadcn Registry 的内容目录（**不再走占位符**）

> registry 的内容（`index.json` / `r/*.json` / `serve.mjs` / `gen.mjs`）由使用者在**本机任意目录**自建，
> 权威定义是 `tools/scripts/start-shadcn-registry.ps1` 的 `$RegistryDir`。文档里**不抄开发机的
> 绝对路径**（换机器即失真），写成「registry 目录（`$RegistryDir` 指向的位置）」这类说明即可，
> 不再为它保留占位符与机器校验。

### 1.5 注释语言的「纯 ASCII 模块」白名单（ISSUE #678）

> 注释一律中文（AGENTS 硬规则 23 / 规范 12 §12.4.6），**唯一例外**是「会被
> `next-code-frame` 渲染到」的构建期模块：Next 的 code frame 按**字节**切串，
> 高亮区间端点落在多字节字符内部时 Rust 侧直接 panic，整个 `next build` 被一个
> 与业务无关的错误带走（规范 launch-and-build §5）。因此那几个文件必须保持纯 ASCII，
> 注释写英文，并在文件头注明原因。
>
> **这一行的「模块清单」就是权威定义本身**（没有第二个事实源）：`scripts/docs/doc-facts.cjs`
> 反向解析本行登记的反引号路径，喂给规范 12 §12.4.6 的 ASCII 比例棘轮。
> 名单越短越好 —— 新增一个必须能说出「它为什么会被 code frame 渲染到」。

| key                          | 名单（权威定义）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | meaning（可读语义）                       | source（权威定义文件）     | extract                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- | -------------------------- | ---------------------------------------------------- |
| `comment.language.asciiOnly` | `src/lib/db-schema-ready.ts`（构建期被加载且是报错现场）、`src/server/db.ts`（每条路由的模块图都拉到）、`src/lib/sqlite/sqlite-pragmas.ts`（被 `src/server/db.ts` 拉进每条路由的模块图，与它同一条例外理由）、`src/lib/sqlite/sqlite-driver.ts`（被 `src/server/db.ts` 直接 import，同上一条例外理由）、`src/lib/sqlite/sqlite-tx-guard.ts`（被 sqlite-driver 与 sqlite-pragmas 拉进同一条构建期模块图，同上一条例外理由）、`src/lib/perf/slow-query.ts`（被 `src/server/db.ts` 直接 import 进构建期模块图，同上一条例外理由） | 注释写英文且源码保持纯 ASCII 的模块白名单 | 本行（清单本身即权威定义） | 解析本行反引号路径；规范 12 §12.4.6 的棘轮读同一结果 |

### 1.6 「声明依赖解析得到吗」的探针清单（ISSUE #1721）

> 这一档判的不是「装没装」，而是「**装上了、也解析得到吗**」—— 本地 `node_modules`
> 停在装某个新直接依赖**之前**时，那个包只以传递依赖的旧版本落在**包自己的私有层**里，
> 两份 lockfile 的文本可以逐字一致，而 `tsc` / `eslint` 报 `Cannot find module`。
> 判据口径与出口见规范 [13.5.13](standards/13-提交与-code-review.md#13513-依赖新鲜度远端改过库的版本本地还在旧的上面干活node-scriptscheck-deps-freshnessmjsissue-1569)、
> 用户侧现场见 [guides/sync-after-pull.md](guides/sync-after-pull.md#31-更安静的一种锁文件对得上而新加的包解析不到issue-1721)。
>
> **这一行的「探针清单」就是权威定义本身**（没有第二个事实源）：`scripts/docs/doc-facts.cjs`
> 反向解析本行登记的反引号包名，喂给同一个判据 —— 与 §1.5 的 ASCII 白名单同一种手法，
> 避免「文档写一套、脚本读另一套」的两份清单各自漂移。
>
> 探针**刻意只有三条**：它们都是跑门禁时无论如何都会解析到的包（`tsc` 要 `typescript`、
> 构建 / 测试要 `next`、a11y 用例要 `axe-core`），多解析一次不产生新的工作。**不要**
> 把全部直接依赖列进来 —— 那份清单会跟着依赖表一起长，每次加依赖都要动判据，正是
> 规范 §12.18 说的「会静默失效的清单」。

| key                  | 探针（权威定义）                         | meaning（可读语义）                                | source（权威定义文件）                                                                                   | extract                                                                                    |
| -------------------- | ---------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `deps.resolveProbes` | `typescript`、`next`、`axe-core`、`pino` | 必须能从仓库根解析到的声明依赖（解析层判据的探针） | 本行（清单本身即权威定义）；执行者：`scripts/launcher-core/worktree.mjs` 的 `unresolvableDeclaredDeps()` | 解析本行反引号包名；判据的 `RESOLVE_PROBES` 与它逐项同源（由回归测试核对，两处不一致即红） |

### 1.7 产品需求总表的两个计数（直观值核对类）

> **功能域数**与**编号化需求条数**是读者第一眼就要看的信息，却也最容易过期：总表加一条
> 需求就要记得回头改数字，而「忘了」不会有人报错 —— 同一件事曾两处各写一个数、互不相同，且没有任何判据会发现。现在**只写在 `docs/product/README.md` 一处**
> （`docs/README.md` 不再抄第二份：单一出处，漏改另一处这种事从结构上消失）。
>
> 这一族按**直观值核对类**处理：文档保留「17 个功能域 100 条编号化需求」这种最可读
> 的形态，脚本从权威源现场提取计数并核对。**不用占位符**：这两个数字恰恰是读者要
> 看的，换成 `{{…}}` 只会更难读；数字留在文档里、漂了由判据拦下。
>
> 那个唯一写处由判据按总表现场核对（`onlyDocs` 只登记 `docs/product/README.md`）；
> 另有一份反向用例钉住 `docs/README.md` **不再出现**这两个计数（回抄即红）。

| key                          | 文档形态（保留直观值） | meaning（可读语义） | source（权威定义文件）                           | extract                   |
| ---------------------------- | ---------------------- | ------------------- | ------------------------------------------------ | ------------------------- |
| `product.domains.count`      | `17 个功能域`          | 产品功能域数        | `docs/product/feature-catalog.md` 的 §2 分域小节 | 数 `### 2.x` 小节标题数   |
| `product.requirements.count` | `103 条编号化需求`     | 编号化需求条数      | `docs/product/feature-catalog.md` 的总表行       | 数总表里以 `FR-` 开头的行 |

### 1.8 数据库表计数（直观值核对类）

> 同 §1.7 的做法。`docs/product/overview.md` §6 与 `launch-and-build.md` 排障表里
> 写过「共 23 张表」，#2477 / #2508 落地后 schema 已是 30 张而文档没跟上（ISSUE #4721）
> —— 手写数字没有判据盯守的必然结果。文档保留直观数字，脚本从
> `src/server/db/schema*.ts` 现场数 `export const … = sqliteTable(` 并核对；
> 业务表数 = 总数 − better-auth 四张（`user` / `session` / `account` / `verification`）。

| key                        | 文档形态（保留直观值） | meaning（可读语义）        | source（权威定义文件）              | extract                               |
| -------------------------- | ---------------------- | -------------------------- | ----------------------------------- | ------------------------------------- |
| `db.tables.count`          | `共 39 张表`           | 数据库表总数               | `src/server/db/schema*.ts` 的表定义 | 数 `export const … = sqliteTable(` 行 |
| `db.tables.business.count` | `业务 35 张`           | 业务表数（非 better-auth） | 同上                                | 总数 − better-auth 四张               |

### 1.9 产物目录布局（字面量核对类 / `kind: layout`）

> **产物路径改过布局之后没有判据回头核**：`generated/projects/<projectId>/<taskId>`
> 这种旧写法在 `docs/product/**` 留了很久（projectId 早已不进路径，项目归属只留在
> `task.projectId` 上），而读者是照着文档去找文件的 —— 找不到时先怀疑自己。
>
> 判据的形态是「**字面量对一份登记值**」，不是启发式：文档里出现
> `generated/<X>/…` 形态的路径字面量时，`<X>` 必须是布局的**第一段**（媒体类型，
> 也就是 `generated/<mediaType>/<模型名>/<modeCode>/<taskId>/` 那一段）或一个
> **固定子层**（`output-paths.ts` 里每个 `path.join(root, "<name>")` 就是一层）。
> 占位写法（`<媒体类型>` / `<mediaType>`）、通配（`generated/**` / `generated/*.json`）、
> 省略（`generated/...`）与路由段（`generated/[...path]`）不判。
>
> **权威源是代码，不是这份表**：布局首段从 `taskOutputSegments()` 的返回体读出，
> 子层从 `output-paths.ts` 现扫，旧布局 `projects/` 从 `PROJECTS_SUBDIR` 读
> （它只用来在文案里点名「这是旧布局」）。
> **执行者**：`scripts/gates/check-doc-layout-and-links.cjs` 的 `checkArtifactLayoutFacts()`，
> 由 `pnpm doc:check` 的 `main()` 调用。

| key               | 文档形态                                           | meaning（可读语义）                                                  | source（权威定义文件）                                                                                                                             | extract                                                                                              |
| ----------------- | -------------------------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `artifact.layout` | `generated/<媒体类型>/<模型名>/<模式码>/<taskId>/` | 产物根目录布局：任务产物的第一段是什么、固定子层有哪些、旧布局叫什么 | `src/lib/media/output-layout.ts`（`ARTIFACT_ROOT_DIR` / `taskOutputSegments` / `PROJECTS_SUBDIR`）与 `src/lib/media/output-paths.ts`（子层根函数） | 读 `taskOutputSegments()` 的返回首段 + 每个 `path.join(root, "<name>")` 的子层名 + `PROJECTS_SUBDIR` |

---

## 2. 路径类引用（文件 / 目录路径）

> 这一类是「文件名 / 路径」本身，出现在文档里是为了让读者知道去哪个文件看。
> 改为占位符反而会**严重伤害可读性**（读者看不懂占位符是哪条路径），且文件
> 重命名/移动属小概率事件。因此**保留原样**，由脚本核对「路径指向的文件确实存在、
> 且位于正确目录」——防止文档写了个不存在的路径（比裸值过期更隐蔽的错误）。
> 新增/移动文件后跑 `pnpm doc:check` 即可发现文档路径失效。

| key                         | 语义                         | 权威路径（应存在）                    | 说明                                                                                                                                                         |
| --------------------------- | ---------------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `path.tauri.conf`           | Tauri 配置                   | `src-tauri/tauri.conf.json`           | 窗口与构建配置                                                                                                                                               |
| `path.lib.rs`               | Rust 壳入口                  | `src-tauri/src/lib.rs`                | 窗口逻辑 / 端口协调                                                                                                                                          |
| `path.dev-launcher`         | 启动编排入口（Windows 双击） | `scripts/dev-launcher.ps1`            | 只做「定位项目根 → 调用 `.mjs` → 透传退出码」的薄入口，**不含任何 Windows 专属编排**（硬规则 12；长度与内容由 `tests/cross-platform-launcher.test.ts` 守着） |
| `path.dev-launcher.mjs`     | 启动编排者（全平台唯一实现） | `scripts/dev-launcher.mjs`            | 端口 / 缓存指纹 / 进度快照 / 回收语义都在这一个文件里，与 `.ps1` 同契约同产物（规范 §3.3）                                                                   |
| `path.dev-launcher-session` | 启动会话锚点                 | `scripts/dev-launcher-session.mjs`    | PID + 心跳落盘，崩溃后仍可回收孤儿                                                                                                                           |
| `path.shell-launch-rs`      | 壳自编排模块                 | `src-tauri/src/shell_launch.rs`       | 起编排器 / 认亲 / 回收 / 运行模式                                                                                                                            |
| `path.start-entry`          | 桌面壳启动入口               | `tools/start/start-tauri.ps1`         | 双击即启动（直启 `app.exe`）                                                                                                                                 |
| `path.start-entry-dev`      | 壳开发入口（Rust 热重载）    | `tools/start/start-tauri-dev.ps1`     | `pnpm tauri dev`                                                                                                                                             |
| `path.build-desktop`        | static 组装脚本              | `scripts/build-desktop.mjs`           | 产出 `src-tauri/static`                                                                                                                                      |
| `path.rebuild-static`       | 重建 static 入口             | `tools/build/rebuild-static.ps1`      | 入口薄壳（逻辑在 tools/scripts/）                                                                                                                            |
| `path.build-tauri-release`  | 重编壳 + 打包                | `tools/build/build-tauri-release.ps1` | 重编壳入口                                                                                                                                                   |
| `path.nvmrc`                | Node 版本                    | `.nvmrc`                              | Node LTS 约定                                                                                                                                                |
| `path.cnb-yml`              | 平台侧流水线配置             | `.cnb.yml`                            | 跑在根组织自托管节点（标签 `win`）上的门禁；两次取向反转见规范 13 §13.5                                                                                      |

---

## 3. 校验范围

> `pnpm doc:check` 校验纳入 `SCOPED_DOCS` 的文档集合，现已**全量纳入** `docs/standards/`
> 的规范正文（01~19 章）、`docs/guides/` 的规范指南与 `docs/product/` 的产品需求文档。
> **篇数不在这里记账**：
> `scripts/docs/doc-facts.cjs` 的 `SCOPED_DOCS` 就是那份清单，多一篇少一篇都以它为准
> （「全量」由 §3.1 的校验范围守卫机器判定：新增规范文档未登记即报错，不再靠人记得）：
>
> - **启动链路类**：`docs/standards/launch-and-build.md`、`docs/startup-hotreload.md`、
>   `docs/guide-non-developer.md`、`docs/guide-stale-code.md`（与
>   `guide-non-developer.md` 同组：应用内「页面跑着旧代码」的处置指南）
> - **含值类引用的文档**：`docs/standards/Comfy-APP-T3-项目开发规范.md`、
>   `docs/standards/16-shadcn-ui与表单校验.md`、`docs/workshop-mcp.md`
>   （MCP HTTP 端口经 `onlyDocs` 仅在 workshop-mcp 校验；ComfyUI 端口经 `onlyDocs` +
>   `otherDocs` 在 workshop-mcp 与主规范「开发端口」行校验）
> - **standards 规范正文**：`01`~`17` 章其余各篇（含路径/规范描述）
> - **guides 规范指南**：`DEV-QUERIES.md`、`PRODUCTION-GAPS.md`、`TESTING.md`、
>   `sync-after-pull.md`
> - **guides 功能流程图**：`feature-workshop-flow.md`、`feature-workflow-library-flow.md`
>   （与规范同样纳入：图里出现的路径 / 值若与源码脱钩，读者会照着**一张过期的图**
>   把控方向，比没有这张图更糟）
> - **product 产品需求文档**：`README.md`、`overview.md`、`feature-catalog.md`、
>   `feature-specs.md`（主篇导航）与 `feature-specs/` 下 26 篇分域详述（按 catalog §2 分域；
>   与流程图同理由纳入 —— 需求条目大量引用代码落点，漂了就会指着一个不存在的实现说「需求已上线」）
>
> **不纳入**：`docs/audits/`（过程文件 —— 它**不是**「没人管」：台账的引用漂移由
> `tests/audits-doc-references.test.ts` 管，判的是「点名一份**已删的棘轮基线**时必须在
> 同一行写明它是历史快照」；射程刻意不收「台账里的路径都得存在」，因为 `src-tauri/static`
> 是构建产物、`docs/standards/12` 是章节号，判它们等于造假红）、`docs/superpowers/`（设计归档）、
> `docs/generated/`（本体系自动生成产物，某次收敛起**不进 git**）。`docs/api/` 曾在此列 —— TypeDoc 链已整体退役，该目录不再存在。
> `docs/glossary.md`（术语表）位于 `docs/` 根、不在 `SCOPED_DOC_DIRS` 内：它由**术语 →
> 所指 → 代码落点**的对照表构成，路径以可读的代码落点写法出现（非「存在性引用」），
> 纳入裸值/路径扫描会因表格里的示例标识符误报；如需把其中某个具体路径升级为存在性核对，
> 按第 4 节补登为 `path` 类 FACTS 即可。
> 规范目录（`docs/standards/`、`docs/guides/`）里**不纳入**的只有两条，且都在
> 脚本的豁免名单里**显式声明并附理由**：`docs/standards/README.md`（文档集索引，
> 只有导航与章节映射）、`docs/guides/reviews/2026-08-30-canvasnode-review.md`
> （代码审查归档，历史快照）。
>
> 这些文档以**路径类引用与规范描述**为主，不含值类裸值。值类引用由登记表 FACTS
> 动态核对；关键基础设施路径由第 2 节 path 类 FACTS 核对存在性。文档正文的细粒度
> 路径（如 `src/env.js`）因大量为**占位、否定性说明、目录约定示例**，不自动扫描，
> 以免误报；如需将某个具体路径纳入存在性核对，按第 4 节把它补登为 `path` 类 FACTS
> 即可。文档删除或新增路径时，同步维护本表与 `docs/README.md` 的文档体系索引。

### 3.1 校验范围守卫（新增文档必须二选一）

> 「全量纳管」此前是人工承诺：`doc:check` 只校验 `SCOPED_DOCS` 里列出的文档，
> **未登记的新文档会被静默跳过**——里面写死过期端口也不会报错。现在由脚本硬性
> 判定，不再依赖人记得登记。

`pnpm doc:check` 会遍历 `docs/standards/`、`docs/guides/` 与 `docs/product/` 下的每个 `.md`：

| 情形                                                                          | 结果                                             |
| ----------------------------------------------------------------------------- | ------------------------------------------------ |
| 在 `SCOPED_DOCS` 里                                                           | 正常参与校验（防裸值 / 核对端口 / 核对路径存在） |
| 在 `SCOPED_DOC_EXEMPTIONS` 里（`scripts/docs/doc-facts.cjs`，**必须附理由**） | 跳过校验                                         |
| 两者都不在                                                                    | **报错**，点名文件并提示登记或豁免               |

豁免名单本身也受校验：理由为空、或指向的文件已不存在 → 同样报错，防止名单
变成过期条目的垃圾桶。新增 / 删除 / 重命名规范文档时，按上表二选一即可。

回归测试见 `tests/check-doc-references.test.ts` 的「校验范围守卫」用例组。

## 3.5 编辑文档与生成文档（双文档机制）

> 为解决「占位符读起来不直观、看不到具体数值」，本体系把同一份文档拆成两态：
>
> | 态           | 位置                                                                     | 内容                                               | 维护者                                                 |
> | ------------ | ------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------ |
> | **编辑文档** | 上表 SCOPED_DOCS 对应的源文件（如 "docs/standards/launch-and-build.md"） | 用语义化占位符 {{app.version}} 作单一事实          | 人写，配合 pnpm doc:check 防裸值回潮                   |
> | **生成文档** | 运行 pnpm doc:render 输出到本机 docs/generated/（**不进 git**）          | 占位符已替换成从源码提取的**真实值**（如 app.exe） | 脚本自动生成，**不手改、不提交**；谁需要原文谁本地生成 |
>
> - **单一事实**：两态共用同一份 FACTS（scripts/docs/doc-facts.cjs），真实值只从
>   源码/配置动态提取，不存在第二事实。改源码 → 谁需要原文谁跑一次
>   pnpm doc:render → 本机那份随之更新（它不进 git，没有「同步到仓库」这一跳）。
> - **生成文档不参与 doc:check**：它含真实裸值，不属于校验范围；校验只针对编辑文档
>   （SCOPED_DOCS），防止编辑态被裸值侵蚀后生成文档误当编辑文档。
> - **何时重新生成**：本地想看带真实值的原文时，运行 pnpm doc:render 刷新本机的
>   docs/generated/。**它不随源码提交**（#3586，`.gitignore` 的 `/docs/generated/`），
>   仓库里只维护编辑态那一态，也没有「同批带上」的配对门禁。
> - **可执行工具**：直接跑 `pnpm doc:check`（校验）与 `pnpm doc:render`（渲染），
>   两条命令跨平台同形；`doc:gen` 那个把它们串起来的入口已删（命令面收敛，见 AGENTS 硬规则 7）。

## 3.6 AGENTS.md ↔ standards 漂移守卫

> 代理自动加载的唯一导航文件 AGENTS.md 位于仓库根，历史上恰好落在 §3「校验范围
> 守卫」的盲区（`SCOPED_DOCS` 只覆盖 `docs/**` 与 `docs/guides/**`）。补上的那部分由
> `scripts/gates/check-doc-references.cjs` 的 `checkAgentsMdDrift()` 承担，**只挡「找
> 不到 / 拼错」这类确定性缺陷**，不挡「章节存在但内容语义漂移」那种要靠 review 的问题。
> **本节这张表只列 `checkAgentsMdDrift()` 里那几个调用所判的东西**（都与 AGENTS.md 直接有关；
> 表跟着那个函数走，所以这里不写它现在有几族）：
>
> | 类别               | 判据                                                                                                                                       | 边界                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | C1 / C3 路径存在性 | AGENTS.md 里**反引号包裹**或 **markdown 链接目标**指向的仓库相对路径必须真实存在（文件或目录）                                             | 仅当路径以允许前缀（`scripts/`、`src/`、`tests/`、`docs/`、`tools/`、`.githooks/`、`src-tauri/`、`changelog.d/`、`public/`、`e2e/`）开头、或属于允许根配置白名单（`package.json`、`README.md`、`AGENTS.md`、`CHANGELOG.md`、`next.config.js`、`eslint.config.js`、`tsconfig.json`、`vitest.config.ts`、`pnpm-workspace.yaml`、`.env.example`、`.nvmrc`、`.mcp.json`、`db.sqlite`）时才纳入核对。通配 `**`、占位符 `<x>`、range 记法 `01~18`、`§` 章节号、代码符号（`Process.Kill()` / `api.x.y.useQuery/useMutation`）、URL / 锚点、`::1` / IP、配置对（`core.hooksPath=.githooks`）一律视为**非路径形态**、跳过。 |
> | C2 章节锚点        | 3 行窗口内同一 bullet 同时出现 `docs/standards/NN-*.md` 与 `§NN.M`（且 `major == NN`）时，去目标文件里定位 `^#{1,6}\s+(§)?NN.M\b` 标题锚点 | 单级 `§N`（如 `§17`）不校验，粒度太粗易混淆；`launch-and-build.md` 无 `NN-` 前缀不进入匹配面，避免与 `standards/NN-*` 里同号章节跨文件误配（本仓库 `§9.5` 在 `standards/09` 与 `launch-and-build` 各有一份）。                                                                                                                                                                                                                                                                                                                                                                                                     |

**本节不是「`pnpm doc:check` 管什么」的那份清单**（ISSUE #2389）。这里过去写死过一句
「判据分三类」，而 `scripts/gates/check-doc-references.cjs` 是**好几族判据共用同一个入口**：
登记表 ⇄ `FACTS` 的键双向一致、§2 的路径类引用、§3.1 的范围守卫、§3.5 的编辑文档裸值、
§3.7 的门禁步骤序号与裸计数、规范 §13.1 那份自查清单 ⇄ 钩子逐字一致，再加上面那张表里的几族。
族的**唯一权威是 `main()` 里那几个 `check*()` 调用** —— 新增一族改的是 `main()`，本节永远
只指到它、不抄它。抄一份清单（哪怕只是它的条数）就是给下一次新增留一条会脱钩的副本，
而这条判据自己正是 §3.7 讲的那件事的执行者：它判别人的副本，却没判自己这一份。

与 AGENTS.md 有关、但**不住在 `checkAgentsMdDrift()` 里**的那一条（原表里那行 C4 挪到这里
的理由就是这条边界）：台账命令口径（防 npm/npx 表述漂移，AGENTS 硬规则 1，判据见 §2）
由 `checkLedgerCommands()` 判，它的遍历集合是 `[AGENTS_MD_PATH, ...SCOPED_DOCS]` ——
把 AGENTS.md 一起遍历，而 AGENTS.md **刻意不进** `SCOPED_DOCS`：进则被
`render-doc-placeholders` 复制成 `docs/generated/AGENTS.md`，产物里没有 {{占位符}} 需要替换、
只是同一份内容，反而误导读者去改产物（规范 拆篇前的 13 §13.5（查 git 历史）「禁止手改生成物」）。那条判据已带
说明性引用豁免（同句出现「改为 / 修正 / pnpm / 禁止 / 违反」放行），无需为本节单开新判据。

守卫的执行者现在在**平台侧**：`.cnb.yml` 的「文档引用与权威源一致」那一格（ISSUE #1975 把它
从 pre-commit 挪走——它判的是读者面的一致性、挡不住任何一次代码回归，逐条实测与口径见
规范 13 §13.5 的「文档引用与权威源一致」那一行）。本地这一格**不再随每次提交自动跑**，所以改完 AGENTS.md 或调整
`docs/standards/**` 章节号后要自己跑一次 `pnpm doc:check`，别把它读成「提交时会顺带判」。
回归测试见 `tests/check-doc-references.test.ts`「AGENTS.md ↔ standards 漂移守卫」段。

## 3.7 门禁步骤的引用口径：写标签，不写序号（ISSUE #1374）

> 引用 `.githooks/pre-commit` 或平台流水线里的某一步时，规范文档与索引**一律写日志里
> 打印的标签**（`── check: <标签>`）或那一步跑的脚本名，不写「第 N 步」。
> 判据 = `scripts/gates/check-doc-references.cjs` 的 `checkGateStepIndexRefs()`。

**为什么序号不能用**：钩子早已是「组 0 + D0 串行前置档 + A/B/C/D 四个并行组」，「第 N 步」在这份形状上
**没有唯一解释**（同一批文档里混着「branch-guard 算第 1 步」与「判据从第 1 条起算」两种口径，
两种口径下各有对不上的），而序号又不属于任何现有事实核 —— 于是每给 D 组追加一步，
文档里那批数字就整体错位一次。**表现不是红，是指到别的判据上**（这比找不到更糟）。
立案时的实测样本：UI 基元复用棘轮的旧序号写作 12 而实际是 D 组第 9 条；生成态文档同步的
旧序号写作 26 而实际第 21 条；另有三处把 **C 组固定清单**里的用例称作「pre-commit 第 23 步」这种序号。

**判据形状**：同一行既要出现 `第 N 步`（含 `第 27/28 步` 这种 range 形态），也要出现
`pre-commit` / `.githooks` / `CI`，才报错。所以 §2.2 那种**过程序号**（它的第 5 步、
`prepare-local-run.ps1` 的第 3 步）不受影响 —— 那种序号正是本条推荐的替代形态之外的正常用法。
豁免与「台账命令口径」那条同族（`checkLedgerCommands()`，它的 AGENTS.md 边界写在 §3.6 表末）：
同行出现「不写 / 别再 / 禁止 / 应写 / 一律 / 改成 / 序号 / 已删 / 历史」等
纠正词，视为在描述这条规则本身。

**序号的近亲：步数也不写（ISSUE #1407，签字口径 (a)）**。同一行出现裸计数（`24 步` 这种）与门禁锚点即报错，
判据 = 同文件的 `checkGateStepCounts()`；命中「第 N 步」的行交给上面那条报，**不双报**。
豁免集合两条共用（#1407 往里加了 `不再` / `过期` 两个纠正词）。
现场：`docs/standards/11` 那节抄过清单的前 6 行并写着「（24 步）」，而那一天 D 组实际是 27 条 ——
数字当场就已经是错的，且没有任何东西会变红，因为步数不属于任何事实核。
**副本一并撤掉**：那份清单的唯一出处是 §13.1，它与钩子 D 组的逐字一致性（含 flag）由
`checkGateChecklistMatchesHook()` 每次提交核对（ISSUE #1404）。

**刻意不扫的面**：`changelog.d/**` 与 `CHANGELOG.md`。碎片是**当时那次变更的账本**
（AGENTS 硬规则 14 / §13.10.5），里面的序号是历史事实，回头改写等于伪造证据。
这条边界由 `tests/check-doc-references.test.ts` 的「历史碎片不被扫」钉住。
`docs/generated/**` 也不扫 —— 它是**本机产物**（#3586 起不入库），改编辑态源文档后
本地跑一次 `pnpm doc:render` 即可还原，没有「提交进 git 的副本」要核。

**标签从哪来**：`grep -n '^  run "' .githooks/pre-commit` 逐字取，或跑一次提交看
`── check:` 那些行；`tests/doc-check-hook-wiring.test.ts` 里的 `dGroupSteps()` 是同一形状的解析器。

## 3.8 用户面文档不许教「运行时不存在的驱动」那一形命令（ISSUE #2580）

> 判据 = `scripts/gates/check-doc-references.cjs` 的 `checkRuntimeAbsentDriverCommands()`。
> 现场是 `docs/guide-database-backup.md`：它教 `require('better-sqlite3')` 的在线
> `backup()` 与 `pragma('integrity_check')`，而**那包是 `devDependencies`**（只给测试基建），
> 桌包用户与 standalone 运行期根本没有它 —— 照指南敲就是 `MODULE_NOT_FOUND`，
> 而备份 / 恢复这条路径动的是**用户数据**。机制早已换成 `VACUUM INTO`
> （`scripts/db/db-backup-core.mjs` 有一节标题就问这件事）、台账 D6 改了、核心改了、
> 「`src/lib/db-backup/backup.ts` 里不许出现那三个字样」的断言也钉了，
> **唯一没跟上的是给用户看的那一页**。

**判据只认命令形状**（`require("better-sqlite3")` / `from "better-sqlite3"`），**不认名字**：
规范里大量正当句子在讲「当年为什么换掉它」（规范 §6.1 那一族、`allowBuilds` 为何对
`better-sqlite3` 显式写 `false`），按名字判就误报一片 —— 而误报的判据活不过一次评审
（AGENTS 硬规则 24 末句同一条纪律）。真正害人的恰好是**能被复制粘贴执行的那一行**，
所以量程收窄到它，代价是「散文里的陈旧说法」仍归人读（那类漂移由 §3.6 的漂移守卫管形状，
不管措辞）。

遍历面**由磁盘现算**，不抄名单（与 §3.6 表末那条同口径）：`README.md`、`docs/README.md`、
`AGENTS.md`、`docs/guide-*.md`、`docs/guides/*.md`。**不含 `docs/standards/**`** ——
那一层要记换型历史，句子会逐字引用旧 API 的形状。豁免与「台账命令口径」同族
（`checkLedgerCommands()`）：同一行出现「没有 / 不存在 / 改为 / 修正 / devDependencies /
测试基建 / 为什么」等纠正词，视为在说明而不是在下命令。

执行者与其余几族同格：平台侧 `.cnb.yml` 的「文档引用与权威源一致」，本地出口
`pnpm doc:check`（它不随每次提交自动跑，理由见 §3.6 末段与规范 13 §13.5 的「文档引用与权威源一致」那一行）。
回归测试 `tests/check-doc-references.test.ts`「用户面文档不许教跑不通的驱动」那一段（5 条）：
两形命令各判红、说明句放行、`main()` 里在场，以及**基线那条绿不许是空面** ——
它先断言面内确有散文提及那个名字，再断言绿，否则有人删掉那两句说明之后，
这条会退化成「什么都判不出来的一条绿」。

**这条判据不管的那一半**：「两份文档对同一件事给出互斥**说法**」（散文 ⇄ 散文）。
这类漂移此前真实发生过并被本族判不出来 —— `docs/standards/15-附录.md` 的技术栈表把数据层
写成「Drizzle ORM + better-sqlite3」、同一份文档与旧版总规范 §11.3 还在教「install 走
node-gyp 编译它、缺 gcc 就失败」，而规范 §6.1 与 `docs/guides/sync-after-pull.md` 记着
运行时用的是 `@libsql/client`、v13 起 install 阶段没有可跑的构建脚本
（订正落在 **ISSUE #2671**）。**两份文件同时进 `doc:check`、两边都绿。**
默认答案仍然是**不新写**这一族的判据：把「按名字判」那条边界让出去，实测读数摆在这儿 ——
把本族放宽到认名字，当场就把 `AGENTS.md` 硬规则 9 里那句「`better-sqlite3` 早已退成
dev-only 测试基建」念成红。「散文 ⇄ 散文互斥」要真做成判据，需要的是**另一种形状**（一个主题只许有一份关键句
出处、其余文档写引用），那是登记制而不是扫描制；先量「现有文档里这种互斥说法命中多少、
其中真违规占多少」再决定，别为一条没量过的判据开第二轮子（AGENTS 硬规则 24 末句 / 27 末段）。

## 3.9 相对 markdown 链接的存在性（`checkRelativeDocLinks()`）

> 判据 = `scripts/gates/check-doc-references.cjs` 的 `checkRelativeDocLinks()`（本体在
> `scripts/gates/check-doc-layout-and-links.cjs`）。
>
> **判什么**：`SCOPED_DOCS` 里每一份文档的**相对 markdown 链接**，解析到该文档所在
> 目录之后，那个路径必须存在（`#fragment` 之前那一段）。
> **为什么**：`docs/product/*.md` 里 3 处写 `guides/codefilm-usage.md` —— 从
> `docs/product/` 出发它解析成 `docs/product/guides/…`，那是**死的**，正确写法是
> `../guides/…`。此前只有 AGENTS.md 有一份路径存在性判据（`checkAgentsMdPaths`），
> `SCOPED_DOCS` 一份都没有。
> **不判什么**：外部 URL / 锚点 / `mailto:` / 代码围栏内 / 行内反引号内的示例 /
> 带 `<占位符>` 与 `{{占位符}}` 的形态 / 锚点（slug）本身是否存在。
> **解析基准是该文档所在目录**（相对路径的语义），不是仓库根。

## 3.10 产物路径布局的核对（`checkArtifactLayoutFacts()`）

> 判据 = 同一文件里的 `checkArtifactLayoutFacts()`，读 `FACTS` 的 `artifact.layout`
> （提取见 `scripts/docs/doc-facts.cjs` 的 `extractArtifactLayout()`，登记见本文件 §1.9）。
> 命中时按两种情形给话术：命中旧布局（`generated/projects/…`）说清「projectId 不进
> 路径」；命中未登记的首段说清允许哪些值。

## 3.11 Markdown 标题结构（`checkDocHeadingStructure()`）

> 判据 = `scripts/gates/check-doc-heading-structure.cjs` 的 `checkDocHeadingStructure()`，
> 由 `check-doc-references.cjs` 的 `main()` 调用（口径与其余几族同格：平台侧
> `.cnb.yml` 的「文档引用与权威源一致」，本地出口 `pnpm doc:check`）。
>
> **判什么**（三条，都是纯结构、没有启发式）：
>
> 1. **单篇最多一个 H1** —— 扫 `SCOPED_DOCS` 与治理索引类文档（`README.md`、`AGENTS.md`、
>    `docs/README.md`、`docs/standards/README.md`、`docs/product/README.md`）。同文本重复时
>    两处行号都点出来：`docs/README.md` 首屏曾有两行逐字相同的总标题（改写保留了旧行又插入新行）。
> 2. **同文不得重复标题**（同级别 + 同文本）—— 同名两节会让锚点撞车，`#anchor` 形态的引用
>    指不到后一处。
> 3. **标题层级不跳级**（**只判治理索引类文档**）—— H1 之后直接进 H3 会让大纲缺一层。
>    **刻意不判 `SCOPED_DOCS`**：规范的分篇承接母章小节号（从 H1 直接进 H3 / H4 是既有形态），
>    判它等于给正确的文档造假红。
>
> **不判什么**：setext 标题（`===` 下划线形）、围栏代码块里的 `# 注释`、缩进四格的代码块。
> 标题解析复用 `scripts/docs/doc-toc.mjs` 的 `parseHeadings()` —— 那套口径只该有一份。
>
> **扫描面守卫**：扫描面上登记了却不在盘上的文档同样报错（登记面与仓库漂了要有人念出来）。
> 回归测试见 `tests/check-doc-heading-structure.test.ts`（6 条，探针落一次性克隆）。

## 3.12 产品需求状态的单一事实源（`checkProductStatusConsistency()`）

> 判据 = `scripts/gates/doc-product-status-consistency.cjs` 的 `checkProductStatusConsistency()`，
> 由 `check-doc-references.cjs` 的 `main()` 调用（口径与其余几族同格：平台侧 `.cnb.yml` 的
> 「文档引用与权威源一致」，本地出口 `pnpm doc:check`）。
>
> **判什么**（三条，都是纯文本形态、没有启发式）：
>
> 1. **状态词表封闭**：词表只在 `docs/product/feature-catalog.md` §1 那张表定义一次
>    （`已上线` / `灰度` / `部分实现` / `计划中` / `已退役`，判据从文档现读、不写死）。
>    §2 状态列与 `docs/product/feature-specs/` 26 篇分域详述每条 `- 状态：` 的首词都必须是这五个词之一。
> 2. **同编号同状态**：`feature-catalog.md` §2 状态列 ⇄ `feature-specs/` 分域详述 `- 状态：` 行；
>    `team-architecture-roadmap.md` §4 登记表 ⇄ `feature-catalog.md` §2。
> 3. **§3 与 §2 同源**：`feature-catalog.md` §3 的「灰度 / 部分实现 / 计划中」三组里点到的编号，
>    其 §2 状态必须就是那个组；反过来 §2 里这三类的编号也必须都在 §3 出现。
>
> **不判什么**：散文措辞、状态括注里的内容、`已上线` / `已退役` 在 §3 的归组
> （它们按定义不进缺口索引）。读不到三份文档一律报红（fail-closed）。
> 回归测试见 `tests/check-doc-product-status.test.ts`（14 条，正控落一次性克隆）。

## 3.13 文档里代码落点是否还在树上（`checkDocStalePaths()`）

> 判据 = `scripts/gates/check-doc-stale-paths.cjs` 的 `checkDocStalePaths()`，由
> `check-doc-references.cjs` 的 `main()` 调用（执行者与其余几族同格）。
>
> **判什么**：`SCOPED_DOCS` 里每一份文档的**代码落点**（反引号里的仓库路径，如
> `src/components/studio/panels/NavItems.tsx`）必须在仓库里查得到。`docs/product/**` 的
> 需求条目把落点当作「代码在哪」的验收依据（`docs/product/README.md` 第 3 条），
> 组件一重构那批路径就集体失效 —— 此前只有人工探针 `pnpm doc:stale-scan` 看得见，
> 而它恒退 0、不进任何门禁，过期会一直攒。
>
> **判据面只有一份**：候选怎么抽、怎么分档（在树 / 免判 / 确定过期候选）都由
> `scripts/docs/doc-stale-scan-rows.mjs` 的 `scanDocRows` 算，本判据只回答
> 「`verdict=stale` 有没有」。只读巡检 `pnpm doc:stale-scan` 读同一份分档，
> 两处不各写扫描循环。
>
> **只判 `verdict=stale`**：`ok`（在树，含可解析的尾段 / 省略扩展名简写）与 `skip`
> （免判：单段名、第三方包、RPC 方法、glob、`.git` 内部、运行期生成物、历史语境）
> 都不判。`symbol` / `anchor` / `count` 三档仍只出候选 —— 那三档零命中可能是框架名
> 或历史自注，机器判不了（§12.18 末句）。
>
> **没有基线**：存量已清零，命中即红。修法三选一 —— 改成当前入口 / 删掉过时描述 /
> 是历史叙述就在同一句写明「已删除」这类语境。
>
> 回归测试见 `tests/check-doc-stale-paths.test.ts`（4 条，探针落一次性克隆）。

---

## 4. 维护规则

1. **改源码/配置里的真实值**：只改源码那一处，跑 `pnpm doc:check` 由脚本自动
   发现文档未同步处，按提示更新占位符（占位符本身不变，变的是它代表的值）。
2. **新增可复用值**：先在本表加一行 `key / placeholder / source / extract`，
   再在文档用占位符替代裸值。
   同一值在**多篇文档**出现且原文形态不同（如 ComfyUI 端口在 workshop-mcp 里是
   无括号 `:8188`、在主规范里是 `localhost:3100` / `:8188` 并列行）时：
   用 `onlyDocs` 声明主适用文档组 + `otherDocs` 追加其余引用点，**不要把引用点
   挪出校验范围**——挪出去等于放弃防回潮，下次改端口这两处就静默过期。
3. **占位符要可读**：`placeholder` 用语义化命名（如 `{{registry.port}}`、`{{comfyui.port}}`），
   禁止 `{{x1}}` 这类晦涩代号；表内 `meaning` 列给出人类可读解释。
4. **本表不存值**：禁止在本表硬编码真实值（那是第二事实）。值只在源码，由脚本提取。
   > 例外的边界：§1.1 表格里出现的 `:3100` / `:3311` 是**文档形态示例**（说明「这类值在文档里
   > 长什么样」），核对一律由脚本运行时提取；`dev.port.derived` 的示例值取自某个检出上的运行
   > 结果，换个检出就是别的数字——这正是它必须由脚本提取、不能写死的原因。
5. **双文档只有一个入库态**：`docs/generated/` 自 #3586 起不进 git，改了编辑文档
   或源码真实值后**不需要也不应该**跑 `pnpm doc:render` 去「同步并提交」；谁需要
   带真实值的原文谁本地跑一次，产物只在本机。仍随提交判的是 `pnpm doc:check`
   （编辑态引用与权威源一致，GA `master-gate.yml` 每笔 master push 跑）。
