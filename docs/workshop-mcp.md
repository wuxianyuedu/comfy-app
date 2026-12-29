# 工坊 MCP（Model Context Protocol）支持

让 AI 客户端能**端到端指挥工坊创作全流程**：脚本 → 角色 → 分镜 → 生图 → 生视频。
同一份工具定义由**应用内 HTTP(Streamable) 路由**与**开发检出的 stdio / HTTP 两个入口**共用，
可由外部 AI 客户端（Claude Desktop / Cline 等）或应用内 agent 连接。

> **哪条入口随包分发**：桌包里只有两条 —— 应用内 `POST /api/mcp`（随应用启停、与应用同端口、
> 默认只监听回环 `127.0.0.1`）与随包 CLI `scripts/platform/agent-film.mjs`（终端里 `node <该脚本> --help` 即可，
> 不需要检出 / pnpm）。`pnpm mcp:stdio` / `pnpm mcp:http` 需要 `tsx` 与 `tools/` 下的 TS 源码，
> **只在开发检出里可用**，不在分发形态内；设置页「AI 指挥」一节展示前两条并支持一键复制。

> **占位符约定**：本文中 `{{...}}` 形式的占位符代表文档引用的真实值（如端口），
> 真实值由 `pnpm doc:check` 运行时从源码/配置动态提取并核对。占位符语义见
> [`docs/reference-facts.md`](./reference-facts.md)。改动上游源码后可运行
> `pnpm doc:check` 检查本文是否有值未同步。

## 架构

- `src/server/mcp/workshop-mcp.ts` — `buildWorkshopMcpServer()`：注册全部工坊工具的
  `McpServer`（同一份工具定义，双 transport 共用）。
- `src/server/mcp/mcp-tool-errors.ts` — **MCP 工具统一错误出口**：在 `registerTool`
  外层收口抛错族、媒体族与 codefilm 族的失败回包，取底层 `cause`、抹掉 SQL / 绑定参数、
  补稳定 `code`、统一 `isError: true` 并落 `logger.error`（详见「工具失败回包」）。
- `src/server/workshop/production-bridge.ts` — **会话 ⇄ 界面真值桥（#2482）**：
  每个会话绑定一个 proj_*（即 `production.id`），内容权威读在 production——
  外部 AI 写入的内容界面刷新即见，界面里的改动 AI 下一次 `workshop_get_session`
  就能读到（`FR-AG-01③`）。`workshopSession` 的内容列退化为写时镜像，
  idea / stage / projectId 才是会话行自己的权威字段；桥之前的遗留会话
  首次写时桥接，只读不写的保持原样。归属口径：`userId` 显式给必须存在，
  缺省落本机最早创建的用户（一个用户都没有时给可行动错误）。
- `src/server/workshop/orchestrator.ts` — 5 阶段流水线逻辑（脚本/角色/分镜/生图/生视频）。
  run 状态读取与活性上报都走上面的 `production-bridge`（`node:sqlite` 的 `workshopDb`），
  **不引 `~/lib/core` 的运行时模块**（那些带 `import "server-only"`，会让两个入口在加载期
  throw）；静态可达面由 `tests/lib-node-only-declarations.test.ts` 守，真实入口冒烟由
  `tests/mcp-entry-smoke.test.ts` 起子进程守。
- `src/server/workshop/repository.ts` — `workshopSession` 会话 CRUD（纯映射函数可单测）；
  create/get/update 三口经桥读写 production。
- `src/server/workshop/db.ts` `llm.ts` `api-channel.ts` — **刻意不依赖 `server-only` /
  `~/env`** 的工坊本地模块，复用同一份 Drizzle schema 与 `llmConfig` 表、API 通道配置，
  因此 stdio（独立 Node 进程）与 Next HTTP 路由都能直接复用。
- `tools/workshop-mcp-stdio.ts` / `tools/workshop-mcp-http.ts` — 两个 transport 入口。
  stdio 入口在加载 MCP 依赖图**之前**把 `LOG_TO_STDERR` 置位，应用日志（pino）改走 fd 2，
  stdout 只走 JSON-RPC 帧；`tests/mcp-entry-smoke.test.ts` 起真子进程触发一次 warn，
  断言 stdout 每行仍是协议帧、warn 出现在 stderr。

> 为什么需要本地模块：原 `api-channel.server.ts`、`llm/server.ts` 顶部 `import "server-only"`，
> 该包在纯 Node 进程会抛错；所以 MCP 服务端用一套不触碰 `server-only` 的实现复用纯函数
> 模块（`script-parse` / `script-parser` / `prompt-builder` / `api-channel-shared`）。

### 库结构状态（写前感知）

`initialize` 的 `instructions` 末尾会附带当前库结构状态与 `GET /api/schema` 读数：
`stale` 时明确写出「写剧本 / 分镜会失败，需要人在界面底部状态栏点『立即同步』确认一次」；
`missing` / `syncing` 同样提示等待或人工同步。写内容工具（元信息、灵感、剧本、角色卡、分镜、
`workshop_apply_script_impact`）在调用前统一检查库结构就绪（状态文件 + `scene` / `shot` 等
关键表现场探测），未就绪时回 `isError` 和同一份可行动说明（含 `/api/schema` 读数），
不再把裸 SQL 失败丢给 AI。启动链路在混批中会先单独应用不丢数据的缺失建表（如 `scene` /
`shot`），剩余删列 / 重建表仍等人在界面确认。

### 工具失败回包（统一错误信封）

所有工坊 MCP 工具（会话 / 媒体 / codefilm 三族）的失败都经 `src/server/mcp/mcp-tool-errors.ts`
统一出口，回给 AI 的失败结果一律满足：

- `isError: true`；文本块为 JSON 对象，至少包含稳定的 `code` 与可读的 `error`，并**保留各族原有
  字段**（如会话族的已有字段、媒体族的 `status: "failed"` / `taskId` / `failed` 列表、codefilm
  族的 `ok: false` / `issues`）。
- `error` 取错误链最底层 `cause` 的可读消息（`rootErrorMessage`），并抹掉 Drizzle 的
  `Failed query:` 包装、`params:` 绑定参数与残存 SQL 语句（`sanitizeErrorMessage`）；不再把
  `insert into ...` 这类裸 SQL 回给 AI。
- `code` 取值：`DB_SCHEMA_STALE`（库结构陈旧 / `no such table`）、`DB_QUERY_FAILED`（其余
  数据库查询失败）、`LLM_NOT_CONFIGURED`（未配置生效模型）、`NOT_FOUND`、`VALIDATION`
  （含入参 schema 拒收与参数校验）、`EXECUTOR_UNAVAILABLE`、`CONFLICT`、`EXECUTION_FAILED`。
- 每次失败写一条 `logger.error("MCP 工具执行失败", { tool, code, error, ... })`（只带工具名 /
  错误码 / 脱敏后的消息，不落绑定参数）。
- 批量工具的 `failed` 数组逐项保留执行器原始错误文本；只要存在失败项即置 `isError: true`，
  顶层 `error` 取首个失败项原因，`ok` / `pending` / `failed` 原样保留。
- SDK 在进入工具回调前的入参校验失败也转成同一 JSON 信封（`code: "VALIDATION"`）。
  取消失败不再吞原因：`cancelMediaTask` 抛错时回 `{ cancelled: false, error: "取消任务：<底层原因>" }`；
  会话不存在时 `renderShotImage` 的 failed 载荷带 `error` 字段。

### 工具 annotations（读写语义与破坏性提示）

`tools/list` 的每个工具都带 `annotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint`
三项均为 boolean），常量与类型统一收口在 `src/server/mcp/mcp-tool-annotations.ts`：

- 纯读工具标 `readOnlyHint: true`（查询 / 列表 / 状态 / 预览 / 校验 / 取回图片）。
- 删除、整幅覆盖、`force` 重生成、取消 / run 控制、影响范围较大的写操作标
  `destructiveHint: true`；对应 `description` 写明覆盖 / 中止 / 失效的是什么、是否可恢复，以及
  **不会连带删除绑定项目**（或明确会删除什么）。
- 幂等设置类（重复调用结果一致）标 `idempotentHint: true`。`workshop_list_script_revisions`
  首次访问会迁移旧 JSON 留档，属于带写入副作用的读，不标 `readOnlyHint`。
- `src/server/mcp/workshop-mcp-inventory.test.ts` 经真实 `tools/list` 判据：每个工具都带完整
  annotations、只读集合与破坏性集合精确对账且互斥、破坏性工具描述写明后果与项目范围；新增工具
  漏标 annotations 会当场红。

## 运行

### 分发形态（桌面包 / 已启动的应用）

先正常启动应用，然后二选一：

- **MCP**：外部 AI 客户端把服务器地址填成当前应用的 `<应用地址>/api/mcp`（Streamable HTTP，
  `POST`，无状态；与 `/api/*` 同端口、同回环约束、同一条写端点同源闸）。地址可从设置页
  「AI 指挥」一节复制。
- **CLI**：在应用载荷目录执行 `node scripts/platform/agent-film.mjs --help`；发起一次成片用
  `node scripts/platform/agent-film.mjs --project <proj_xxx> --idea "<创意>"`。它走应用同款端口
  解析器（`scripts/app-port.mjs`），不需要 devDependencies。另外两条项目入口：
  `--list-projects` 列出界面项目列表的全部项目；`--new "<创意>"` 自建项目后立刻发起成片
  （内部借 MCP 建会话拿真实 projectId，见下节）。

### 开发检出

```bash
# 1) 确保 workshopSession 表已建（启动器会自动 push；手动也可）：
pnpm db:push            # 或 pnpm exec drizzle-kit push --force

# 2) 配置 LLM 与 API 通道（与界面设置 UI 共享同一份配置）：
#    - LLM：界面「设置」写入 llmConfig 表，或环境变量 LLM_BASE_URL/LLM_MODEL/LLM_API_KEY
#    - 生图/生视频：data/workshop-api-settings.json（HTTP 通道）

# stdio：供外部 AI 客户端连接（如 Claude Desktop 的 mcpServers 配置）
pnpm mcp:stdio

# HTTP：独立服务，默认 http://127.0.0.1:{{mcp.http.port}}/mcp（Streamable，无状态）
pnpm mcp:http

# 应用内 MCP：随应用启动即可，地址 <应用地址>/api/mcp（无独立端口）
```

**独立入口的端口与数据根契约**：`pnpm mcp:http` / `pnpm mcp:stdio` 只在开发检出里可用，
不随桌包分发（分发形态见上节）。HTTP 端口不再写死：由 `scripts/app-port.mjs` 的
`resolveMcpHttpPort` 按检出绝对路径推导到 `MCP_HTTP_PORT_BASE` 起的独立端口族（与 dev 端口
族分离），`MCP_HTTP_PORT` 可显式覆盖；启动时把应用根、数据根、端口来源与 cwd 校准结果念到
stderr。两个入口都会在加载 MCP 模块图前把 cwd 校准到入口所属检出根（`resolveRepoRoot()`），
因此外部客户端给的 cwd 不对也不会让配置或产物分家；工坊数据根经
`src/server/workshop/data-root.ts` 按应用同一口径解析（`COMFY_APP_DATA_DIR` 优先，否则
`<应用根>/data`），两份检出并行时端口、配置与产物各归各的。若用 `tsx <检出>/tools/workshop-mcp-*.ts`
从外部 cwd 直接起（如桌面客户端配置），还需给 `tsx` 指 `TSX_TSCONFIG_PATH=<检出>/tsconfig.json`
以解析 `~` 路径别名；走 `pnpm mcp:http` / `pnpm mcp:stdio` 时 pnpm 已按检出根就位，无需另设。

> **默认可达面只有本机回环**。这组工具会写库、删会话、发起出图/出视频（花的是本机额度），
> 而入口本身没有鉴权 —— 所以「谁连得上」就是唯一的信任边界：
>
> - 桌包 standalone 与 Windows 启动器固定监听 `src/lib/endpoints.ts` 的 `LOOPBACK_HOST`；
>   `pnpm dev` / `pnpm start` 也缺省显式向 Next 传 `-H 127.0.0.1`（共用件
>   `scripts/launcher-core/next-listen-host.mjs`），裸启动不会监听所有网卡。
> - 仅当手动显式传 `-H/--hostname` 指定非回环地址（例如 `-H 0.0.0.0` 做局域网联调）时，
>   监听面才会扩到该地址，且启动日志会打印一行风险提示：`/api/mcp` 等无鉴权写端点同网段可达。
>   联调结束请去掉该参数，恢复默认回环。
> - 跨源默认**关闭**（本机原生 MCP 客户端不需要 CORS）。确有浏览器客户端时，用
>   `MCP_HTTP_ALLOWED_ORIGINS` 逐条登记具体 origin（逗号分隔，不做通配），命中才回该 origin；
>   非浏览器客户端不带 `Origin`，所以监听地址仍是实际信任边界。
> - 形状与默认监听由 `tests/mcp-http-entry-loopback.test.ts` 钉住（独立 HTTP 入口绑回环 +
>   不许通配；`dev` / `start` 缺省回环与非回环告警），改回去就红。

Claude Desktop 示例（`claude_desktop_config.json`；**开发检出专用**，桌包改用上面的
`/api/mcp` HTTP 地址）：

```json
{
  "mcpServers": {
    "comfy-workshop": { "command": "pnpm", "args": ["mcp:stdio"], "cwd": "<项目根>" }
  }
}
```

## 工具清单（以 `src/server/mcp/**` 的 `registerTool` 为权威源，下表逐条列全 —— 故意不写死数字）

| 工具                                   | 作用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workshop_create_session`              | 新建会话（可带 `projectId` 绑定界面侧**既有**项目，或 `episodeId` 直接把项目挂到某一集；缺省新建一对 project + production 行），返回 `sessionId` 与**真实** `projectId`（proj_*，可直接喂给 CLI）。**幂等边界**：同参数重试在 5 分钟窗口内返回同一会话、不重复建；要开新会话换参数即可                                                                                                                                                                                                                                                                                                                                              |
| `workshop_list_sessions`               | 列出会话摘要                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workshop_get_session`                 | 按 `include` 投影返回状态（`script` / `characters` / `scenes` / `shots`，缺省只含 `shots`）：镜头默认只回摘要（id / 序号 / 状态 / 有无图 / 有无片 / 评审结论），支持 `shotOffset` / `shotLimit` 分页，`shotDetail: "full"` 才回镜头全文                                                                                                                                                                                                                                                                                                                                                                                             |
| `workshop_delete_session`              | 删除会话（**只删会话行**，绑定项目仍留在界面项目列表）；要删项目请用 `workshop_delete_project`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workshop_delete_project`              | 按 `projectId`（proj_*）删除整个项目并级联清理：project / production / 绑定会话 / 成片 / 任务行与磁盘产物，不可恢复；与 `workshop_delete_session` 的差别是后者只删会话行                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `workshop_set_meta`                    | 改标题 / 类型 / 基调 / 梗概 / 视觉圣经（`visualBible`）/ 额外负面清单（`negativeExtra`）；写圣经会重算角色与镜头提示词，项目已挂集时同步落一份系列级 `kind=style` 资产                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workshop_set_idea`                    | 写灵感                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workshop_generate_script`             | LLM 把灵感扩写为剧本 + 解析场景                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `workshop_set_script`                  | 直接写剧本（可同步解析场景）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workshop_extract_characters`          | LLM 从剧本提取角色卡（统一 schema：年龄 / 性别、外貌、服装、性格、气质、风格标签）；长剧本按场景分批调用并合并（每批带上一场前情摘要），回包 `notice` 标明超长截断时未处理的场景范围                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workshop_set_characters`              | 直接写角色卡（重算提示词）；每项 `id` 可省略：省略 = 服务端分配唯一 `char_` 前缀 id（不要自编 id，复用旧 id 会让参考图与评审张冠李戴），传已有 id = 覆盖该角色；描述附最小可用示例                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `workshop_build_storyboard`            | LLM 拆分分镜（匹配场景/角色，重算提示词）；长剧本按场景分批提取并合并，回包 `notice` 标明超长截断时未处理的场景范围；回包带 `quality: { blocking, warnings }`（与自主 run 同一口径的分镜质量判据与字段联动提示）                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workshop_set_storyboard`              | 直接写分镜（`prompt` 默认由服务端重算；显式 `promptOverridden: true` + 非空 `prompt` 时保留人工覆盖值）；每镜 `id` / `index` 可省略：`id` 省略 = 服务端分配唯一 `shot_` 前缀 id（给已有 id = 覆盖该镜头），`index` 省略 = 按数组顺序补 1..N（显式值保留，不要求从 1 连续，重复会由质量判据提示）；回包带 `quality: { blocking, warnings }`：重复 id / 重复 index / 悬空角色或场景 / 全部镜头无角色 / 总时长为 0 等与自主 run 同一口径，字段不自洽提示随回包返回但不阻断写入                                                                                                                                                         |
| `workshop_generate_image`              | 为镜头/角色生图（`channel: "api"`）——默认提交即回 `taskId`，不在本次调用内等出图；被人工驳回（`approved: false`）或分镜质量判据 blocking 的镜头拒绝提交并列出原因；`returnImage: true` 时单镜同步等出图并在回包附带 MCP `image` 内容块（默认最长边 ≤1024）；批量传 `shotIds` 或 `only: "missing" \| "stale"`，逐镜返回 `{ ok, failed: [{ shotId, error }] }`                                                                                                                                                                                                                                                                        |
| `workshop_get_image`                   | 取一张产物图并回 MCP `image` 内容块（base64 + mimeType，默认最长边 ≤1024，可传 `maxWidth` 64–4096）：`sessionId + shotId` 取镜头图、`sessionId + characterId` 取角色定妆照，或直接传 `url`（`/api/generated/...` / `file://` / `data:` / `http(s)`）；回包含 image 块与文本 JSON（尺寸、MIME、是否降采样），供多模态 AI 看图做视觉 QA                                                                                                                                                                                                                                                                                               |
| `workshop_submit_video`                | 提交图生/文生视频任务（提交即回 `taskId`，**该 id 是成片 id**，随包 `pollWith: "workshop_poll_video"`）；同样支持 `shotIds` 批量与 `only` 过滤，`stale` 自动 force 重出；逐镜可带 `duration` / 画幅（`ratio`+`clarity` 或老口径 `size`，按视频场景尺寸表折算）/ `frames` / `fps` / `seed` / `continuityFromShotId`（尾帧接力）——api 通道透传，comfyui 由模板数值占位承接；缺占位或多占位经 `paramsNote` 对账回包、接力回落经 `continuityNotice` 注明，入参不被静默吞；结果用 `workshop_poll_video(sessionId, shotId, waitSeconds≤60)` 等并回写 `clipUrl`（也可用 `workshop_poll_task` / `workshop_get_task_status` 按同一 id 查询） |
| `workshop_poll_task`                   | 有界等待任务（`waitSeconds ≤ 60`）：单个传 `taskId`，批量传 `taskIds` 汇总 `{ ok, pending, failed: [{ taskId, error }] }`；也认视频成片 id（先查成片再查任务账本）；到点未完成回 `pending: true` + 当前进度 + `nextPollSeconds` —— 超时不是失败，可反复调用继续等                                                                                                                                                                                                                                                                                                                                                                   |
| `workshop_poll_video`                  | 轮询视频任务，完成时回写 `clipUrl`；支持 `waitSeconds`（0–60，默认 0 立即返回）有界等待到终态，超时回 `pending: true` + 当前进度 + `nextPollSeconds`（不是失败，可续等）；批量传 `shotIds` 返回 `{ ok, pending, failed: [{ shotId, error }] }`                                                                                                                                                                                                                                                                                                                                                                                      |
| `workshop_get_task_status`             | 按任务 ID 查询生成任务状态（与应用任务同一账本；成片合成 `compose:<sessionId>` 与视频成片 id 都能识别，不再误报「任务不存在」）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `workshop_cancel_task`                 | 按任务 ID 取消生成任务（与应用任务同一账本；成片 id / `film:` 前缀先落成片取消）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workshop_review_script`               | 评审整份剧本（文本）：判定写回 `scriptReview`（与界面同一份），回包带 `verdict` 与 `history`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workshop_revise_script`               | 按上一轮剧本评审的低分维度与问题定向改写剧本，旧版留档到独立 `scriptRevision` 表（与界面同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workshop_list_script_revisions`       | 列出会话绑定项目的剧本历史版本（AI 改写 / 回退前留档，新的在前，含正文与当时评审判定快照）；旧 JSON 留档首次访问自动迁入                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `workshop_restore_script_revision`     | 回退到指定历史版本：当前内容先留档一版（可再次回退撤销），旧评审与人工裁决作废（`invalidatedAt`），run 的评审指纹清空待复评                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `workshop_review_shot`                 | 对单个分镜镜头做文本评审，判定写回 `shot.review`（与界面同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workshop_review_shot_image`           | 对单个分镜镜头已生成图片做视觉评审（看图 + 定妆照），判定写回 `shot.imageReview`（需该镜头已有图片）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workshop_review_character`            | 对单张角色卡做文本评审，判定写回 `character.review`（与界面同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `workshop_autoselect_shot`             | 对同一镜头的 2~4 个候选生图任务逐张视觉评审，均分最高者胜；赢家判定写回 `shot.imageReview`（与界面同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `workshop_regenerate_shot`             | 评审不合格后重出单镜：`mode=gacha` 同提示词换种子，`mode=reprompt` 据评审意见改写提示词（可传 `newPrompt`）；镜头退回并 rev 自增（与界面同一份）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `workshop_list_voices`                 | 列出会话内角色音色绑定（`voice` / `voiceId`）、去重音色、匹配 TTS 的工作流候选（`ttsWorkflows`）、BGM 库曲目（`bgmTracks`）与当前会话音频设置（`bgm` / `subtitles` / `ttsWorkflowId`）                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `workshop_set_shot_audio`              | 逐镜配音（TTS）：文本取 `text` 或镜头 `dialogue`，音色取 `voiceId`（缺省沿用镜头覆写 / 角色 `voiceId` / `voice.timbre`），可传 `speed` / `ttsWorkflowId`；有界等待 `waitSeconds≤55`，成功回写 `shot.audioUrl`，超时回 `pending` + `taskId`（后台继续等并自动回写）                                                                                                                                                                                                                                                                                                                                                                  |
| `workshop_upload_audio`                | 导入外部音频为镜头对白轨：`dataUrl`（`audio/*;base64`）或本机 `path`（MP3/WAV/M4A/AAC/FLAC/OGG/OPUS/WEBM，≤100MB），音频收进产物根下 `audio/workshop/<sessionId>/`（`generated/<媒体类型>/…` 布局）并回写 `shot.audioUrl`                                                                                                                                                                                                                                                                                                                                                                                                           |
| `workshop_set_bgm`                     | 设置会话级 BGM：`trackId` 取 BGM 库文件名（库中不存在会拒收），`preset:"none"` 或 `trackId:""` 清空；`volume` 0–2（默认 0.35）、`ducking` 默认 true；落 `data/workshop-audio/<sessionId>.json`                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workshop_set_subtitles`               | 设置会话级字幕：`on`（默认 true）、`wordLevel`（默认 false）、`language`（默认 zh-CN，透传 TTS）；落 `data/workshop-audio/<sessionId>.json`，`compose_final` 建片时用于字幕烧录与整片 SRT                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `workshop_compose_final`               | 成片合成：写合成清单；`render:true` 时交给应用内成片管线（`composeFilm`）后台合成 mp4，可指定 `resolution` / `fps` / `encodeProfile`（`master` 母版 / `review` 审片）/ `interpolate` / `audio`（`{ dialogue, bgm, loudnorm }`，`bgm` 缺省沿用会话设置，`bgm:false` 关闭），缺镜默认严格报错不产出；零镜头 / 缺片段在提交前同步校验并直接回可行动错误，不建任务；合成后黑帧/静音观感自检读数随回包 `audit` 返回；预检通过后提交即回 `taskId`                                                                                                                                                                                         |
| `workshop_set_comfy_workflow`          | 配置 ComfyUI 通道（默认模型 / 自定义生图 / 图生视频工作流模板）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `codefilm_generate_contract`           | 把剧本交给 LLM 编译为制片合同（共享地图 / 镜头表 / 时间轴 / 动作节拍），最多 3 次有界 QA 修复重试                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `codefilm_validate_contract`           | 合同静态 QA：时间轴连续性 / 实体引用 / 节拍顺序 / 成本上限，逐条返回字段路径                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `codefilm_preview_shots`               | 合同 → 工坊镜头表 + 逐镜生成入参（不落库、不入队）；失败与校验工具同形回 `{ ok:false, error, issues }`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `codefilm_start_render`                | 代码成片入队：保存 / 更新 / 复用一个制片合同并逐镜入队渲染，立即返回 `filmId` 与各镜句柄（`renderId` / `status`）；传 `contract` 新建或更新，只传 `filmId` 复跑已有成片                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `codefilm_get_status`                  | 代码成片进度：查逐镜渲染与成片合成状态；`wait=true` / `waitSeconds`（默认 50、上限 60）有界等待，到上限回 `{ ok:true, pending:true, timedOut:true }`（可续查，不是失败），真实渲染 / 合成失败回 `{ ok:false, error, outcome:"failed", issues }`；全部镜头完成后自动合成并回 `finalVideo` 与 `path`                                                                                                                                                                                                                                                                                                                                  |
| `codefilm_cancel`                      | 取消代码成片渲染：`filmId` 取消该片全部排队 / 进行中的渲染，`renderId` 取消单次渲染（二选一）；返回被取消的 `renderId` 列表                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `codefilm_get_film`                    | 取代码成片结果：成片地址 `finalVideo`、磁盘路径 `path` 与各镜采用版本（有采用指针取采用版，否则回落最近成功版；逐镜含 `renderId` / `outputUrl` / `status` / `adopted` / `fallback`）                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workshop_preview_script_impact`       | 只读：给定新剧本回答「哪些镜头会受影响」（`replanShotIds` / `reimageShotIds` / `untouchedShotIds` / `tier`），不写库、不起生成                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workshop_apply_script_impact`         | 把剧本改动落成选择性重生成：受影响镜头标 stale 并重指向新场景，未受影响镜头原样返回                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `workshop_estimate_run`                | 只读：按当前镜头数投影生图 / 生视频次数与费用（与事后归集同一把尺）；`localOnly=true` 时费用如实落 `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `workshop_get_run_status`              | 查看绑定项目的 run 状态与下一步动作（含 `currentStep` / `source` / `liveActivity` / `log`）；未绑定项目返回 `idle`；`wait=true` / `waitSeconds`（1–60，默认 50）有界等待到下一停点，超时回 `pending: true` 可续等                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workshop_start_run`                   | 启动绑定项目的自主成片 run（与界面 / CLI / tRPC 同一份 `run`）：支持 `approvalMode`（`auto` / `stage` / `shot`）、图与视频工作流、`skillSlug`、`episodeId`、视觉圣经 / 负向词 / 风格锚 / 画幅 / 帧率 / TTS / 预算等；默认立即返回 `runId`（兼 `handle`）与当前 run，不阻塞；`wait=true` 或 `waitSeconds`（≤60）做有界等待，`auto` + wait 可一键跑到终态，超时 `pending: true` 可续等                                                                                                                                                                                                                                                |
| `workshop_control_run`                 | 统一控制绑定项目的自主成片 run：`action` 取 `pause` / `resume` / `approve` / `cancel` / `regenerate_shot`；前四动词与 tRPC `run.pause/resume/approve/cancel` 共用 `runControlDecision`（写回同一份 `production.run`），`approve` 可带 `appendBudget`；`regenerate_shot` 需 `shotId` 与 `mode`（`gacha` / `reprompt`，可带 `newPrompt`）并经应用媒体执行器重出单镜                                                                                                                                                                                                                                                                   |
| `workshop_run_to_next_stop`            | 复合工具：薄封装应用内 `run.start`（经 `workshop.startRun` 应用执行器启动同一份 run，可选 `episodeId` 把项目挂到该集），再用有界轮询等到 `awaiting_approval` / `done` / `failed` / `paused` / `cancelled` 停点返回当前 run 与 action；当前 run 仍在 `running` 时**复用并继续等待，不重启 run、不清空审批与镜头裁决**；`waitSeconds` 默认 50、上限 60，到点未停回 `pending: true`，可用 `workshop_get_run_status(wait=true, waitSeconds≤60)` 续等                                                                                                                                                                                    |
| `workshop_run_pause`                   | 暂停绑定项目的自主执行 run（`running` / `awaiting_approval` → `paused`）；入参 `sessionId`，写回与界面操纵台同一份 `production.run`，界面刷新即见                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workshop_run_resume`                  | 从 `paused` 恢复（`paused` → `running`）；入参 `sessionId`；应用内宿主拉起执行引擎，stdio 宿主返回 `engineKick=unavailable`，改用 `pnpm agent:film --resume` 或界面推进                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `workshop_run_approve`                 | 对等待中的审批停点点头放行（`awaiting_approval` → `running`）；入参 `sessionId`；应用内宿主拉起执行引擎继续推进，stdio 宿主返回 `engineKick=unavailable`，改用 `pnpm agent:film --approve` 或界面点头                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `workshop_run_cancel`                  | 取消绑定项目的自主执行 run（终态幂等：`done` / `failed` / `cancelled` 原样回显）；入参 `sessionId`，写回与界面同一份 `production.run`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `workshop_list_series`                 | 列出当前用户（或 `sessionId` 所属用户）的系列，用于给会话 / 资产选系列归属                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `workshop_create_series`               | 新建系列（`title` / 可选 `description` / `styleSlug`），返回含 `id` 的系列行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `workshop_list_episodes`               | 列出集：可传 `seasonId` 或 `seriesId`（遍历该系列全部季），不传则列当前用户所有集                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `workshop_create_episode`              | 新建一集：可传 `seasonId`，或传 `seriesId`（复用首季，缺季自动建首季），返回含 `id` 的集行                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `workshop_list_series_assets`          | 列出某系列的跨集资产（`seriesId` / 可选 `kind: style｜scene｜shot`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `workshop_create_series_asset`         | 在系列资产库登记跨集复用的风格 / 场景 / 镜头资产（`seriesId` / `kind` / `name` / 可选 `alias` / `data`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `workshop_link_series_asset`           | 把系列资产挂到某一集（`assetId` + `episodeId`，或传 `sessionId` 反查其项目所属集）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `workshop_unlink_series_asset`         | 解除某一集（或会话项目所属集）对某份系列资产的引用                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `workshop_promote_character_to_series` | 把工坊会话项目里的角色卡（可只给 `characterId`）提升 / 合并进所在系列的角色库并关联到集                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `workshop_list_assets`                 | 列出与界面资产库同一张表的资产（可选 `scope` / `category` / `mediaType` / `projectId` / `q` / `subdirPrefix` / `skip` / `take` / `sessionId`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `workshop_add_to_asset_library`        | 把某镜头已生成的图片复制进界面资产库（同界面「加入资产库」，`sessionId` + `shotId`，可选 `category` / `scope` / `subdir`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

## AI 指挥全流程（推荐顺序）

`create_session` → `generate_script`（或 `set_script`）→ `extract_characters`（或
`set_characters`）→ `build_storyboard`（或 `set_storyboard`）→ `generate_image`
（全片批量用 `only: "missing"`，剧本改动后重跑用 `only: "stale"`）；生图后可先
`get_image`（或生成时 `returnImage: true`）把图作为 `image` 内容取回来看一眼，确认视觉质量再决定重出 →
`submit_video`（同样支持批量与 `only`）+ `poll_video`（可带 `waitSeconds≤60` 有界等）/ `poll_task`（支持 `shotIds` / `taskIds` 批量，视频成片 id 两处都能查）。
有对白的镜头再走音频面：`list_voices` 看音色 / TTS 工作流 / BGM 曲目 → `set_shot_audio` 逐镜 TTS
或 `upload_audio` 导入外部音频（回写 `shot.audioUrl`）→ `set_bgm` / `set_subtitles` 设会话级 BGM 与字幕，
然后 `compose_final(render:true, audio:{ dialogue, bgm, loudnorm })` 合成并读回 `audit`（黑帧 / 静音秒数）。
所有写操作带 `sessionId`；读会话先用 `get_session` 的默认镜头摘要并按 `shotOffset` / `shotLimit` 分页，
需要剧本/角色/场景全文时再通过 `include` 点名取。自主执行优先一步调用
`workshop_run_to_next_stop`（薄封装 `run.start` + 有界等停点；run 仍在 `running` 时复用当前 run 只续等，不重启也不清空审批裁决），不必让外部 AI 自己逐阶段编排。

## MCP → CLI 交接（建会话拿 projectId → CLI 发起 run）

两个入口共用同一份项目真值：MCP 的 `workshop_create_session` 在新建会话时一并建一对
project + production，**回包就带真实 projectId**（未传 `projectId` 时也不再是 null）；
把这个号直接交给 CLI 即可发起自主成片，不必再调 `workshop_list_sessions` /
`workshop_get_session` 反查：

```text
MCP:  workshop_create_session { "title": "一只猫", "idea": "..." }
  →  { "sessionId": "sess_...", "projectId": "proj_..." }
CLI: pnpm agent:film --project proj_... --idea "..."
```

CLI 自己也能站在项目这一侧：`pnpm agent:film --list-projects` 列出界面项目列表里的
全部项目（id / 名称 / 上次更新），`pnpm agent:film --new "一句话创意"` 自建项目后
立即发起 run —— 它走应用内 MCP 的同一个 `workshop_create_session` 工具拿 projectId，
不为 CLI 另立第二套建项目逻辑。两者都走与应用同端口的解析器，`--url` 可覆盖。

照制作 playbook 走时，CLI 的成片参数与 `run.start` 同名贯通：

```bash
pnpm agent:film --project proj_... \
  --visual-bible-file bible.md --negative-extra "no neon" \
  --style <skill-slug> --size "16:9" --clarity 2k --fps 24 \
  --episode ep_... --script-file script.md \
  --image-workflow <img-wf> --video-workflow <vid-wf> --approval auto
```

`--script-file` 会在起跑前把剧本写进项目（跳过 LLM 从一句话扩写）；`--idea` 服务端上限
500 字符，CLI 先校验并给可读错误。`--visual-bible-file` / `--negative-extra` 会并入逐镜生图
与成片提示词；`--style` 走风格锚，`--size` / `--clarity` / `--fps` 落成片与逐镜参数；
`--episode` 把项目挂到该集，成片随集归档。

## 范围与限制

- **提示词模型方言**：送给生图 / 生视频模型的提示词按方言编译——`tag`（英文 tag + 质量前缀，画风触发词前置）、`natural`（英文短句）、`video`（只保留画面可见信息）。画幅、声音、参考注解、避免清单与台词等元信息不再拼进模型提示词（各自走参数位）。方言可在工作流条目上声明 `promptDialect`，未声明时按底模族 / 任务类型推断；`workshop_generate_image` / `workshop_submit_video` 也接受显式 `promptDialect`，回包用 `promptDialect` / `promptDialectReason` / `promptDialectSource`（`declared` / `inferred` / `default`）说明本次采用哪一种及原因。角色与镜头的英文描述字段（`appearanceEn` / `costumeEn` / `descriptionEn`）在拆镜、角色提取阶段一并产出，中文描述保留给审阅。
- **生图 / 生视频双通道**：`channel: "api"` 走用户配置的可控 HTTP 端点（与界面设置 UI 共享
  `data/workshop-api-settings.json`）；`channel: "comfyui"` 直接调用本地 ComfyUI 的
  `/api/prompt` → `/api/history` → `/api/view`，纯 Node 进程可用。
  - 生图：默认内置**动漫向** SDXL txt2img 预设（`animagineXL40_v4.safetensors`，28 步 /
    cfg 5.5 / `euler_ancestral` / `normal` + 动漫默认负面词）。`workshop_generate_image`
    的 `seed` 缺省随机、显式传入可复现，回包带本次实际 `seed`；可用
    `workshop_set_comfy_workflow` 配置 `checkpoint` / `steps` / `cfg` /
    `samplerName` / `scheduler` 覆盖默认档。默认底模在 ComfyUI 中不存在时，报错会指引
    到模型库或 `search_models` 找可用动漫底模，再通过 `workshop_set_comfy_workflow`
    设置 `checkpoint`（也可配置 `imageWorkflow`）。
  - 自定义 `imageWorkflow`（ComfyUI API 格式）支持 `{{prompt}}` / `{{negative}}` /
    `{{image}}` / `{{imageN}}` / `{{width}}` / `{{height}}` / `{{seed}}` / `{{steps}}` /
    `{{cfg}}` / `{{checkpoint}}` / `{{samplerName}}` / `{{scheduler}}` 占位符；
    模板没写占位符时不会改动对应节点。
  - 生视频：需先在 `data/workshop-comfy-settings.json`（或 `workshop_set_comfy_workflow`
    的 `videoWorkflow`）配置 **图生视频(i2v) 工作流模板**（含 `{{prompt}}`/`{{negative}}`/
    `{{image}}` 占位，导出自 ComfyUI 的 API 按钮）——因为 i2v 依赖具体模型，无法内置通用图。
    逐镜入参可再写 `{{duration}}`/`{{frames}}`/`{{fps}}`/`{{width}}`/`{{height}}`/`{{seed}}`
    数值占位承接（画幅按视频场景尺寸表折算注入）；给了参数但模板没占位、或占位在而参数没给，
    都在回包 `paramsNote` 注明，入参不被静默吞。`continuityFromShotId`（入参或分镜定稿存的）
    指定来源镜头时，先抽其片段尾帧当本镜首帧，失败回落定稿首帧并回包 `continuityNotice`。
    未配置时生视频会给出明确指引。
- **成片合成**：`workshop_compose_final` 默认只产出合成清单 JSON（与界面 FinalComposer 对齐）；
  `render: true` 时改走应用内成片管线（`createFilmFromProject` → 复用已有镜头片段 →
  `composeFilm`），片段统一转码，保留并混入片段音轨/对白/BGM，带字幕、ffprobe 质量闸与交付自检，
  产物落 `generated/films/<filmId>.mp4` 并回 `filmId`。`resolution` 支持 `1k` / `2k` / `4k`
  （及 `720p` / `1080p` / `1440p` / `2160p` / `4K` 别名，缺省取项目成片规格 / 16:9 1080p），`fps` 支持 1–120 整数
  （缺省 24 fps）；`encodeProfile` 缺省母版档（`crf 17 / preset slow`），`review` 为审片档（`crf 20 / preset medium`）；
  默认按输出帧率做帧保持，显式 `interpolate: true` 才开启 `minterpolate` 插帧；
  上传远程/普通本地片段会先收进产物根。缺镜默认 `strict: true`：不建片、不产出 mp4，
  回包列出缺镜的镜号与原因；`strict: false` 才用其余镜头合成并在回包保留缺镜清单。
  提交前同步预检零镜头与结构缺镜（无片段 / 视频任务未完成），失败直接回可行动错误、
  不建后台任务；会话 `stage` 只在有分镜时才会推进到 `final_edit`（零镜头会话调
  `compose_final` 不改 stage）。
- 会话与界面共享同一份 production（#2482）：`workshopSession` 行带 `projectId`，
  内容权威读在 production；**推荐用 `workshop_create_session` 的 `projectId`
  绑定界面侧已有项目**——不绑就新建一个（界面的项目列表里能看到它）。
  `workshop_create_session` 的 `title` / `type` / `tone` / `logline` 在新建项目时
  一并写进 production；绑定既有项目时按 patch 语义只改显式给出的字段，
  未传的字段保持项目原值；`type` 不在词表时 `create_session` / `set_meta`
  都直接报错，不再静默回落。注意绑定后的第一次写动作以会话内容落库（会覆盖该项目原有内容，
  操作者自己把握；审批停点见 `FR-AG-02`）。
- **评审与重出单镜**：`workshop_review_script` / `workshop_revise_script`（剧本）、
  `workshop_list_script_revisions` / `workshop_restore_script_revision`（剧本历史版本列表与回退）、
  `workshop_review_shot`（镜头文本）/ `workshop_review_shot_image`（镜头生图视觉）/
  `workshop_review_character`（角色卡）提供评审闭环，`workshop_regenerate_shot`
  （`mode: gacha | reprompt`，可选 `newPrompt`）重出单镜，`workshop_autoselect_shot`
  对同镜头多候选任务优选赢家。它们都经应用内同一执行器落到会话绑定项目的
  production（与界面同一份 review 列），不在 MCP 复制评审逻辑；CLI 提供同名语义的
  `review-*` / `regenerate-shot` / `autoselect-shot` 命令。
- **run 启动与控制**：`workshop_start_run` 启动同一份 run 并默认立即返回 `runId`（兼 `handle`），可带 `wait=true` / `waitSeconds≤60` 做有界等待（`approvalMode=auto` + wait 可一键跑完；超时 `pending=true`，用 `workshop_get_run_status` 带 `wait` 续等）；`workshop_control_run` 的 `action` 覆盖 `pause / resume / approve / cancel / regenerate_shot`，写回与界面 / CLI / tRPC 同一份 `production.run`；`workshop_get_run_status` 只读查看 `run + action`（含 `currentStep/source/liveActivity/log`），`liveActivity` 为 MCP 分阶段工具上报的实时活性、不改变 `run.status`。`workshop_run_to_next_stop` 与 `workshop_run_pause / resume / approve / cancel` 作为兼容入口保留；`workshop_regenerate_shot` 与 `workshop_control_run(action=regenerate_shot)` 共用同一重出执行器。
- 本地 ComfyUI 必须**正在运行**（启动器会自动拉起；或手动启动），MCP 进程通过
  `COMFYUI_BASE`（默认 `http://127.0.0.1:{{comfyui.port}}`，带端口探测）连接。
