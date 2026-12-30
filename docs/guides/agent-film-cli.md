# 工坊 CLI（`agent:film`）使用指南

> `pnpm agent:film`（随包入口 `node scripts/platform/agent-film.mjs`）是工坊 AI 自主成片的
> 命令行入口：对运行中的应用发起一次 `run.start`、轮询到终态，并能暂停 / 恢复 / 批准 / 取消
> 同一份 run。它只做「发起 + 观察 + 控制」，模型调用与 ComfyUI 执行都在目标应用进程里完成。
>
> 旗标与退码的权威源是 `scripts/platform/agent-film*.mjs` 与 `--help`；本篇与
> `--help` 的旗标集合由 `tests/agent-film-options.test.ts` 对账。配套文档：
> [工坊 MCP 支持](../workshop-mcp.md)（逐阶段工具与交接）、
> [《出端之刃》制作 playbook](production-playbook-chuduan-zhi-ren.md)（五步工作流）、
> [AI 短片五步工作流](ai-short-film-workflow.md)、
> [代码成片 CLI](agent-codefilm-cli.md)（`pnpm agent:codefilm`：合同 → 逐镜渲染 → 成片路径）。

## 1. 前置条件

- **应用在跑**：开发检出用 `pnpm dev` 起应用；桌包/分发版直接启动应用即可。CLI 不直接
  调模型或 ComfyUI，只通过 HTTP 访问应用的 tRPC 与 MCP 端点。
- **端口怎么来**：CLI 默认地址走 `scripts/app-port.mjs` 的 `resolveAppPort(resolveRepoRoot())`
  （`.env` 的 `COMFYAPP_PORT` → 按检出路径推导 → 兜底），与 `pnpm dev` / 启动日志同一条解析链；
  换检出或改端口后以窗口打印的端口为准，或显式传 `--url http://127.0.0.1:<端口>` 覆盖。
  解析细节与端口边界见 [启动与构建规范 §1.1](../standards/launch-and-build.md)。
- **首次使用**：先启动一次应用，让本机数据库与默认用户（本机单用户，无需登录）落库；在
  「设置 → 本地模型 / 远程模型」配好 LLM（本地 Ollama 或远端供应商），并准备至少一个
  图类工作流与一个视频类工作流（工作流库里的 id，分别传给 `--image-workflow` /
  `--video-workflow`）。只给 `--script-file` 可以跳过「一句话扩写剧本」的 LLM 调用，
  但角色提取、分镜拆分（以及开启 `--auto-review` 后的评审）仍需要 LLM。
- **有目标项目**：用 `--list-projects` 找 `proj_*`，或直接 `--new "<创意>"` 自建项目。
- **分发版路径**：桌包/应用载荷目录里执行 `node scripts/platform/agent-film.mjs --help`；
  不依赖 pnpm / tsx。开发检出可用 `pnpm agent:film`（等价于前者）。

## 2. 最短路径：列项目 → 发起 → 批准 → 取成片

```bash
# 1) 看有哪些项目（id / 名称 / 最近更新）
pnpm agent:film --list-projects

# 2) 发起并观察一次自主成片（stage 粒度会在每个阶段停点停住）
pnpm agent:film --project proj_... --idea "一个关于月球修理工的短片" \
  --image-workflow <image-wf> --video-workflow <video-wf> \
  --approval stage

#    退出码 10 = awaiting_approval（审批停点）；批准一次后继续观察到下一停点
pnpm agent:film --project proj_... --approve

# 3) 只查当前状态（不轮询、不控制）；可加 --json 给机器读
pnpm agent:status --project proj_...

# 4) 想一口气跑完：用默认 approval=auto，或加 --auto-approve 自动批准停点
pnpm agent:film --project proj_... --idea "..." --image-workflow <image-wf> \
  --video-workflow <video-wf> --approval auto
```

到达 `done` 后，成片产物由应用落在产物根 `generated/films/<filmId>.mp4`，也可在界面「成片」
页签查看 / 播放；CLI 只负责把 run 推进到终态并报告状态，不下载或搬运成片文件。

## 3. 命令模式

### 3.1 发起 / 观察

- `--project <proj_...> --idea "<创意>"`：发起一次 run；`--idea` 是目标 / 扩写提示，服务端上限
  500 字符，CLI 会先在本地校验并给出可读错误。
- `--project <proj_...> --script-file <md>`：起跑前把剧本写进项目，跳过剧本扩写；`--idea` 可
  同时给（作为执行目标），没有 `--idea` 也可只给 `--script-file`。
- `--new "<创意>"`：先经应用内 MCP 的 `workshop_create_session` 建一对 project + production
  拿到真实 `projectId`，再按上述流程发起成片；不会另立第二套建项目逻辑。`--json` 下建出的
  项目 / 会话 id（`createdProjectId` / `sessionId`）进最终文档。
- 默认轮询到终态；`--auto-approve` 在 `awaiting_approval` 停点自动批准并继续观察；
  `--dry-run` 只打印将发出的 HTTP 调用（不发送网络请求）。

### 3.2 控制一次在跑的 run

`--pause` / `--resume` / `--approve` / `--cancel` 与界面操纵台写同一份 `production.run`。
一次只能给一个，且与 `--idea` / `--status` 互斥：`pause` / `cancel` 发完即回；`approve` /
`resume` 后会继续观察到下一停点或终态。

### 3.3 查询与项目

- `--status`（`pnpm agent:status` 同义）：只读查询 run 状态与下一步动作，不轮询。`--json`
  输出 `{ "ok": true, "outcome": …, …快照字段 }`；非 JSON 模式输出 `status=… source=… step=… 下一步=…`。
- `--list-projects`：读 `project.list`，输出界面项目列表里的 id / 名称 / 更新日期；`--json`
  输出 `{ "ok": true, "projects": [ { "id", "name", "updatedAt" } ] }`（`updatedAt` 是应用回包的原值：
  字符串或毫秒数）。
- `--delete-project <proj_...>`：经应用内 MCP 的 `workshop_delete_project` 删除整个项目，
  级联清理 project / production / 绑定会话 / 成片 / 任务与磁盘产物（不可恢复）；
  与 `workshop_delete_session`（只删会话行、项目留在列表）不同。`--json` 输出
  `{ "ok": true, "outcome": "done", "deleted": true, "projectId": "proj_..." }`。
- `--json`：**stdout 恒为单一 JSON 文档**，每个模式、每条路径都是；进度行 / 运行日志 / 自动批准
  提示改走 stderr，不混进 stdout。
  - 成功：`{ "ok": true, "outcome": <done | failed | timeout | awaiting_approval | paused | cancelled | unknown>, …快照字段 }`
  - 失败：`{ "ok": false, "outcome": "failed" | "usage", "error": { "code", "message" }, "errors"?: [每条用法错误] }`，
    退码见 §5；`error.code` 的取值见 §5 末段
  - 评审动作：`{ "ok": true, "result": … }`（不加 `--json` 时仍是 `result` 本身一份 JSON）
  - `--json` 配 `--help`：`{ "ok": true, "help": … }`；`--dry-run` 打印将发出的请求（本身就是
    一份 JSON 文档，不带 `ok` / `outcome`）

### 3.4 评审与重出单镜（需 `--session <sessionId>`）

走应用内同一套工坊执行器（与 MCP 的工具同一落点）：

- `--review-script` / `--revise-script`：评审整份剧本 / 按评审意见定向改写。
- `--script-revisions`：列出剧本历史版本（新的在前，含正文与当时评审判定快照）。
- `--restore-script-revision <versionId>`：回退到指定历史版本；当前剧本先留档（可撤销），旧评审与人工裁决作废。
- `--review-shot <shotId>` / `--review-shot-image <shotId>` / `--review-character <characterId>`：
  单镜文本评审 / 单镜生图视觉评审 / 角色卡评审。
- `--autoselect-shot <shotId> --task-ids <id1,id2,...>`：2~4 个候选生图任务里视觉优选。
- `--regenerate-shot <shotId> --mode gacha|reprompt [--new-prompt "<文案>"]`：重出单镜。

## 4. 旗标全表

| 旗标                                                           | 取值                                    | 作用                                                                  |
| -------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------- |
| `--url`                                                        | `<appBase>`                             | 覆盖应用地址（默认走端口解析链）                                      |
| `--project`                                                    | `<proj_...>`                            | 目标项目 id                                                           |
| `--episode`                                                    | `<episodeId>`                           | 启动前把项目挂到某一集（`--new` 经 create_session，否则经 run.start） |
| `--idea`                                                       | `"<创意>"`                              | 执行目标 / 一句话创意（≤500 字符）                                    |
| `--script-file`                                                | `<md 文件>`                             | 起跑前直写剧本，跳过 LLM 扩写                                         |
| `--visual-bible-file`                                          | `<md 文件>`                             | 视觉圣经文件（并入逐镜提示词）                                        |
| `--negative-extra`                                             | `"<负面清单>"`                          | 额外负面提示词（并入每镜 negative）                                   |
| `--style`                                                      | `<slug>`                                | 风格锚（skill slug）                                                  |
| `--skill`                                                      | `<slug>`                                | Skill 阶段策略（提示词 / 负向词 / 阈值 / 候选与定妆照张数）           |
| `--size`                                                       | `W:H`（如 `16:9`）                      | 画幅比例，两边都是 1~3 位正整数（缺省沿用项目成片规格 16:9）          |
| `--clarity`                                                    | `1k` / `2k` / `4k` / `1M` / `2M` / `4M` | 像素档，不分大小写、归一成档位名（`2K` → `2k`；缺省沿用项目规格）     |
| `--fps`                                                        | 正整数                                  | 成片输出帧率（缺省沿用项目规格 24 fps；逐镜仍按 16 fps 生成）         |
| `--image-workflow`                                             | `<id>`                                  | 逐镜生图工作流 id                                                     |
| `--video-workflow`                                             | `<id>`                                  | 逐镜出片视频工作流 id                                                 |
| `--approval`                                                   | `auto` / `stage` / `shot`               | 审批粒度（默认 `auto`；其它取值退 2）                                 |
| `--auto-review`                                                | 开关                                    | 生图后自动评审，不合格抽卡重出                                        |
| `--auto-approve`                                               | 开关                                    | 审批停点自动批准并继续观察                                            |
| `--pause` / `--resume` / `--approve` / `--cancel`              | 控制动词                                | 控制一次在跑的 run（互斥，一次一个）                                  |
| `--poll`                                                       | 正整数毫秒                              | 轮询间隔（默认 3000）                                                 |
| `--timeout`                                                    | 正整数毫秒                              | 总等待预算（默认 1800000，即 30 分钟）                                |
| `--dry-run`                                                    | 开关                                    | 只打印将发出的请求，不发网络                                          |
| `--json`                                                       | 开关                                    | stdout 恒为单一 JSON 文档（形状见 §3.3；退码不变）                    |
| `--status`                                                     | 开关                                    | 只查当前 run 状态                                                     |
| `--list-projects`                                              | 开关                                    | 列出界面项目                                                          |
| `--new`                                                        | `"<创意>"`                              | 自建项目后立即发起成片                                                |
| `--delete-project`                                             | `<proj_...>`                            | 删除项目及其绑定会话 / 产物（不可恢复）                               |
| `--session`                                                    | `<sessionId>`                           | 评审 / 重出动作所需的工坊会话 id                                      |
| `--review-script` / `--revise-script`                          | 开关                                    | 剧本评审 / 定向改写                                                   |
| `--script-revisions`                                           | 开关                                    | 列出剧本历史版本                                                      |
| `--restore-script-revision`                                    | `<versionId>`                           | 回退到指定剧本历史版本（当前版先留档，旧判定作废）                    |
| `--review-shot` / `--review-shot-image` / `--review-character` | `<shotId>` / `<characterId>`            | 单镜文本评审 / 单镜生图视觉评审 / 角色卡评审                          |
| `--autoselect-shot`                                            | `<shotId>`                              | 抽卡优选（配合 `--task-ids`）                                         |
| `--task-ids`                                                   | `<id1,id2,...>`                         | 候选任务 id（2~4 个）                                                 |
| `--regenerate-shot`                                            | `<shotId>`                              | 重出单镜                                                              |
| `--mode`                                                       | `gacha` / `reprompt`                    | 重出模式（默认 `gacha`；其它取值退 2）                                |
| `--new-prompt`                                                 | `"<文案>"`                              | reprompt 时的新提示词                                                 |
| `--help`                                                       | 开关（`-h` 等价）                       | 打印帮助                                                              |

**未知旗标 / 缺值 / 非法取值一律退 2**，不再静默沿用默认值：

- 不认识的旗标报「未知旗标 <你写的那个>」并提示最接近的已知旗标（前缀或编辑距离最近的那一个），
  不再被忽略后照常发请求。
- 带值的旗标后面必须跟一个值：到了参数末尾、或紧跟的是另一个旗标，都退 2。
- `--approval`、`--mode` 只认表里列出的值；`--poll` / `--timeout` / `--fps` 必须是正整数；
  `--size` 必须是 `W:H`；`--clarity` 必须是像素档之一。
- 缺 `--project` 时的提示按模式分叉：控制动词与 `--status` 只作用于已有项目，提示里不会让你去用
  `--new`（那两种模式与 `--new` 互斥）。

## 5. 退出码

| 码   | 含义                                                                  |
| ---- | --------------------------------------------------------------------- |
| `0`  | `done`：全流程完成，已出片                                            |
| `1`  | `failed` / 未知状态 / 请求失败（HTTP 非 2xx、连接失败等）             |
| `2`  | 用法错误（参数互斥 / 缺参 / 文件读不到 / 目标超 500 字符）            |
| `3`  | 超时（轮询超过 `--timeout`）                                          |
| `10` | `awaiting_approval`：停在审批停点，等待 `--approve`                   |
| `11` | `paused`：已暂停，等待 `--resume`                                     |
| `12` | `cancelled`：已取消                                                   |
| `13` | `schema_stale` / `schema_not_ready`：库结构未就绪，需人工同步后再发起 |

发起前 CLI 会只读一次 `GET /api/schema`（`--new` 也在建项目之前）：`stale` / `missing` /
`syncing` 时不发 `run.start` / `create_session`，直接以退出码 `13` 退出并在 stderr 给出
「到界面底部状态栏点立即同步」与 `/api/schema` 读数（`--json` 下 stdout 为
`{ "ok": false, "outcome": "schema_stale" | "schema_not_ready", "error": { "code", "message" }, "phase", "schema" }`）。

`--json` 的输出始终带 `ok` 与 `outcome` 字段：成功 `ok: true`，`outcome` 取值：`done` / `failed` /
`timeout` / `awaiting_approval` / `paused` / `cancelled` / `schema_stale` / `schema_not_ready` / `unknown`。外层脚本把 `0` 当成功；`10`/`11`/`12`
是「非失败但未完成」，不要当成成片完成。

`--json` 下失败也是 stdout 上的一份文档：`{ "ok": false, "outcome": "usage"（退 2）| "failed"（退 1）| "schema_stale" | "schema_not_ready",
"error": { "code", "message" } }`，人读模式那句原文在 `message` 里。`error.code` 是稳定串：

| `error.code`                          | 含义                                                                |
| ------------------------------------- | ------------------------------------------------------------------- |
| `USAGE`                               | 参数不对（未知旗标 / 缺值 / 取值非法 / 互斥 / 缺必填）              |
| `FILE_UNREADABLE` / `FILE_EMPTY`      | `--visual-bible-file` / `--script-file` 读不到 / 内容为空           |
| `APP_UNREACHABLE`                     | 连不上应用（没起、端口不对）                                        |
| `HTTP_<状态码>`                       | 应用回了非 2xx；`message` 就是人读模式那句 `HTTP <状态码>: …`       |
| `PROJECT_NOT_FOUND` / `NO_PRODUCTION` | run.* 回 412 后的细分（见 §7）                                      |
| `MCP_ERROR`                           | `--new` 建会话 / `--delete-project` 删项目时应用内 MCP 工具调用报错 |
| `DELETE_FAILED`                       | `--delete-project` 回包 `deleted: false`（项目不存在或未删除）      |
| `SCHEMA_STALE` / `SCHEMA_NOT_READY`   | 发起前库结构未就绪；到状态栏点「立即同步」并确认后重试              |
| `BAD_RESPONSE`                        | 应用回包不是合法 JSON                                               |
| `INTERNAL`                            | 其它未预期异常                                                      |

## 6. 与 MCP 的分工与交接

- **CLI 适合**：一句话 / 剧本直接跑到成片、批处理、CI / 脚本里的自动成片、从命令行控制同一条 run。
- **MCP 适合**：逐阶段精修与观察 —— 会话 / 元信息、`workshop_set_script` /
  `workshop_set_characters` / `workshop_set_storyboard`、批量生图 / 视频与任务轮询、音频与
  字幕、`workshop_estimate_run`（执行前预估）、`workshop_preview_script_impact` /
  `workshop_apply_script_impact`（剧本改动影响面）、系列 / 集 / 系列资产 / 资产库目录工具。
  完整工具清单见 [工坊 MCP 支持](../workshop-mcp.md)。
- **交接**：MCP `workshop_create_session`（或应用内 HTTP `POST /api/mcp`）回包带真实
  `projectId`（`proj_*`）；把它交给 CLI 的 `--project` 即可发起同一条流水线。CLI 的 `--new`
  内部也是调同一个 `workshop_create_session` 工具，两者共享同一份项目真值。
- **分发形态**：应用内托管 MCP 在 `POST /api/mcp` 随应用启停、桌包可达；`pnpm mcp:stdio` /
  `pnpm mcp:http` 仅开发检出可用；CLI 脚本随应用载荷分发（见 [工坊 MCP 支持](../workshop-mcp.md)）。

## 7. 常见失败与出口

| 现象 / 报错                                                          | 原因与出口                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fetch failed`，提示应用未在 `<url>` 监听（带解析到的端口）          | 应用没起或端口不对：先 `pnpm dev` / 启动桌包；按窗口打印的端口传 `--url http://127.0.0.1:<端口>`；端口解析链见 [启动与构建规范 §1.1](../standards/launch-and-build.md)                                                                                                                                                                                                  |
| `未知旗标 …（你是不是想写 …？）`                                     | 旗标写错了：报错里带最接近的已知旗标，照它改；全部旗标见 §4 或 `--help`                                                                                                                                                                                                                                                                                                 |
| `项目不存在：<id>（不在项目列表里，用 --list-projects 核对 id）`     | `--project` 的 id 不在项目列表里。run.* 回 412 后 CLI 会补查一次 `project.list`：id 不在列表就报这句（`--json` 下 `error.code` 为 `PROJECT_NOT_FOUND`）；用 `--list-projects` 核对 id，或 `--new` 自建                                                                                                                                                                  |
| `该项目还没有生产数据（先在工坊产出内容再启动）`                     | `--project` 是列表里的项目、但还没有 production 行（同一次补查里 id 在列表里才保留服务端这句；`--json` 下 `error.code` 为 `NO_PRODUCTION`）：先在工坊 / MCP 产出内容，或 `--new` 自建                                                                                                                                                                                   |
| `…（想补查项目列表区分「项目不存在」，但补查失败：…）`               | 上面那次补查自己失败了（应用在两次请求之间退出等）：按括号里的原因处理，原 412 的归因保留                                                                                                                                                                                                                                                                               |
| `缺少图类工作流（imageWorkflowId），无法逐镜生图` / 视频阶段缺工作流 | 起始入参没带工作流 id：从工作流库取图类、视频类工作流 id，分别传 `--image-workflow` / `--video-workflow`                                                                                                                                                                                                                                                                |
| `尚未配置生效模型：请先在「设置 → 本地模型/远程模型」…`              | LLM 未配置：在设置里选择或填写模型名；本地 Ollama 没起会报 `连不上本地服务…`，先启动 Ollama / LM Studio 或改用远端供应商；`--script-file` 只能跳过剧本扩写，角色 / 分镜仍需 LLM                                                                                                                                                                                         |
| `本机还没有任何用户…（production 行需要 userId）`                    | 首次使用先启动应用完成初始化（本机单用户会自动落默认用户）；再重试 `--new` / `--project`                                                                                                                                                                                                                                                                                |
| 退出码 `10`（`awaiting_approval`）                                   | 审批停点：按提示运行 `pnpm agent:film --project <proj> --approve`，或重新发起时加 `--auto-approve` / 用 `--approval auto`                                                                                                                                                                                                                                               |
| 退出码 `11`（`paused`）/ `12`（`cancelled`）/ `3`（`timeout`）       | 分别用 `--resume` 恢复、重新发起；超时则看 `--status` / `--json` 确认停在哪个动作，按需加大 `--timeout`                                                                                                                                                                                                                                                                 |
| 退出码 `13`（`schema_stale` / `schema_not_ready`）                   | 库结构陈旧或缺表：到应用界面底部状态栏点「立即同步」并确认一次（或终端跑 `pnpm db:push`），等 `/api/schema` 变为 ready/synced 后再发起                                                                                                                                                                                                                                  |
| 退出码 `2`（用法错误，stderr 会带 HELP）                             | 检查互斥参数（如控制动词与 `--idea`）、必填 `--project`/`--idea`/`--script-file`、文件路径与 `--idea` 500 字符上限；`--fps` 须正整数；未知旗标（报错里带最接近的旗标）、带值旗标缺值、`--approval` / `--poll` / `--timeout` / `--size` / `--clarity` / `--mode` 取值非法也都退 2。`--json` 下 stdout 是 `{ "ok": false, "outcome": "usage", … }`，HELP 不再往 stderr 倒 |
| `--review-*` / `--regenerate-shot` 报错缺少 `--session`              | 评审 / 重出动作需要工坊会话 id：从 `workshop_create_session` / 界面项目对应会话拿到 `sessionId` 再传给 `--session`                                                                                                                                                                                                                                                      |

## 8. 照 playbook 五步走的命令序列

① 资产库（系列 / 集 / 系列资产 / 角色提升）与 ④ 连续性接力（`Shot.continuityFromShotId`）目前
通过 MCP 工具或界面录入（见 [工坊 MCP 支持](../workshop-mcp.md) 与
[《出端之刃》制作 playbook](production-playbook-chuduan-zhi-ren.md)）；② 视觉圣经 / ③ 剧本 /
画幅 / 帧率 / 集归属由 CLI 同批参数传入：

```bash
# ② + ③：视觉圣经、禁止清单、风格锚、剧本文件、画幅 / 帧率、集归属一次传入
pnpm agent:film --project proj_... \
  --visual-bible-file docs/.../bible.md \
  --negative-extra "no photorealistic, no neon, no text/watermark" \
  --style <style-slug> \
  --size "16:9" --clarity 2k --fps 24 \
  --episode <episode-id> \
  --script-file docs/.../script.md \
  --image-workflow <image-wf> --video-workflow <video-wf> \
  --approval auto

# 需要停点人工确认时改用 --approval stage，再按提示 --approve；只看状态用：
pnpm agent:status --project proj_...
```

剧本可先用 MCP `workshop_preview_script_impact` 预览影响面、再用 `workshop_apply_script_impact`
选择性重生成；成片完成后在界面「成片」页签或 `generated/films/<filmId>.mp4` 取成片，失败 /
废片保留在产物根留档（见 playbook §5）。
