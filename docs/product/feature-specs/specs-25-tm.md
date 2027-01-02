# 25. 团队化架构（FR-TM）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.25 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 路线裁决见 [team-architecture-roadmap.md](../team-architecture-roadmap.md)。本域全部 `计划中`：
> 「行为与验收」是本阶段拆实施单时的判据，未落地前不宣称能力在场。

---

#### FR-TM-01 本机单用户与团队形态边界、阶段化迁移路线

- 状态：计划中
- 需求：明确本机形态是主干、团队形态是分阶段迁移目标；先质量、再团队、最后规模；把本机不变量
  （本机 SQLite 表结构、产物目录布局、项目 / 镜头数据模型）与团队必须改项（身份、存储位置、
  队列归属、审批 / 审计、分享权限）逐项列成边界表，并为每个阶段给出出口判据。
- 行为与验收：`docs/product/team-architecture-roadmap.md` §2.1 边界表逐项给出本机不变量 / 团队必须改、
  阶段、对应 FR 与前置，后续 FR-TM-02 ~ 07 的实施单都能在表里指到自己的阶段与前置；§2.2 写明当前
  无登录流程现态（无登录页 / 登录开关，无会话回落演示用户）与身份入口作为阶段 ② 第一项，且不是
  回滚移除登录流程的那次裁决（FR-AU-03 保持本机无登录默认）；§3.1 给出阶段 ①/②/③ 出口判据，
  阶段 ③（共享存储与 Render Farm）必须带真实多机环境读数且以 host 档（FR-QE-02）为前置；
  §2「不做边界」明确云同步在阶段 ③ 前不启动；路线变更同批改本篇与 catalog（README §5）。
- 落点：`docs/product/team-architecture-roadmap.md`（§2.1–§3.1）、`docs/product/feature-catalog.md` §2.25。

#### FR-TM-02 本机形态内先行能力：评审包导出 / 导入意见、项目打包

- 状态：已上线（服务端评审包 / 项目包接口与项目主页界面入口均已上线）
- 需求：不引入多用户即可在团队间交换评审意见与整个项目包。
- 行为与验收：
  - `reviewPackage.exportReviewPackage` 导出 zip：`script.md`、`shots.csv`（镜号 / 描述 / 台词 / 时长）、
    `frames/`（逐镜定稿图与草图）、`characters/`（角色定妆照与三视图）、`review.yaml`（script / shots /
    characters 三段，每条带 `pass` / `note` / `rating` 空表），并写入项目内容指纹（`fnv1a64:`）；读不到的
    产物记入 `missingAssets`，不阻断其余条目。
  - `reviewPackage.importReviewPackage` 解析 `review.yaml`（坏格式拒收，项目 id 不一致拒收），逐条转调
    `run` 路由既有 `setHumanVerdict` / `setHumanRating` / `setScriptHumanVerdict`，不新造裁决写入口；
    项目指纹变化时返回 `stale` 与旧版提示但仍写回；未知镜头 / 角色只进 `errors` 不中断其他条目；角色与
    剧本评分没有既有写入通道时在 `notes` 里明说忽略，超长备注截断写回并说明。
  - `reviewPackage.exportProjectPackage` 导出 `manifest.json` + `project.json` + `production.json` +
    `assets/`（项目与生产数据里引用的全部产物）；`reviewPackage.importProjectPackage` 新建独立项目 id，
    资产写到新项目目录并改写节点与 production 里的产物地址，原项目与原产物不动。
  - 项目主页提供「评审包与项目包」界面入口（`ProjectPackageSection` + `useReviewPackageActions`）：
    导出评审包 / 项目包触发 zip 下载并展示文件名、大小、摘要与缺失产物；导入评审意见上传 zip 后展示
    `stale` 旧版提示、`notes` 与逐条 `errors`；导入项目包展示新项目 id、资产数量与 warnings，并广播
    `comfyapp:canvas-store-changed` 刷新项目列表；动作进行中禁用按钮，失败落 toast 且不冒充成功。
  - 全程不引入登录、用户、角色或共享存储；`db-backup` 只做整库 / 整应用备份，不当作单项目包复用。
- 落点：`src/lib/review-package/**`、`src/server/api/routers/review-package.ts`、`src/server/api/root.ts`；
  `src/components/studio/project-home/ProjectPackageSection.tsx`、
  `src/components/studio/project-home/hooks/use-review-package-actions.ts`、
  `src/components/studio/project-home/ProjectHomePage.tsx`；
  用例 `src/lib/review-package/review-package.test.ts`、`src/server/api/routers/review-package.test.ts`、
  `src/components/studio/project-home/ProjectPackageSection.test.tsx`、
  `src/components/studio/project-home/hooks/UseReviewPackageActions.test.tsx`；
  `docs/product/team-architecture-roadmap.md` §3（阶段 ①）、`docs/product/feature-catalog.md` §2.25。

#### FR-TM-03 RBAC 六角色与对象级权限

- 状态：部分实现（服务端 RBAC 矩阵与对象级强制已落地；身份入口 / 角色管理界面待接）
- 需求：导演 / 编剧 / 美术 / 后期 / 制片 / 观察者六角色，对项目 / 集（含系列与剧本）/ 镜头（含成片与生成）/
  资产 / 设置五类对象有「看 / 改 / 批 / 删」矩阵，且在一处强制。
- 行为与验收：
  - 角色矩阵 v1 入库：`docs/product/team-architecture-roadmap.md` §4.1（导演全权；编剧改集不改镜头；
    美术 / 后期改镜头与资产、不改剧本；制片可批项目 / 集 / 镜头 / 资产与设置、不可删设置；观察者所有对象只看）。
  - 服务端唯一强制点：`authedProcedure` 的 RBAC 中间件（`src/server/api/trpc.ts`）调用
    `src/server/lib/rbac-enforce.ts`；对象级归属解析（项目 / 系列 / 集 / 镜头 / 资产归属人视为导演）收在同一辅助模块，
    授权按最具体对象 → 上层对象 → 全局匹配，跨项目授权不顶替本项目。
  - 无角色不能读 / 写越权对象：越权一律 `FORBIDDEN` 并写 `permission_denied` 审计；授予 / 变更 / 撤销角色写
    `role_changed` 审计（`rbac.listAssignments` / `rbac.assignRole` / `rbac.revokeRole`）。
  - 本机单用户路径保留：没有 `teamMember` 记录时继续走旧路径，不因 RBAC 被锁死；身份入口（登录 / 会话 /
    当前成员解析）与角色管理界面仍待接入。
  - 与 G-BOARD 看板只读 controller（§17）不重复实现权限。
- 落点：`src/lib/auth/rbac.ts`、`src/lib/auth/rbac-client.ts`、`src/server/lib/rbac-enforce.ts`、
  `src/server/db/schema-team.ts`、`src/server/api/routers/rbac.ts`、`src/server/api/trpc.ts`、
  `src/server/lib/audit.ts`；用例 `src/lib/auth/rbac.test.ts`、`src/server/api/routers/rbac.test.ts`；
  `docs/product/team-architecture-roadmap.md` §4.1；本单实施。

#### FR-TM-04 审批权限、操作审计日志、AI 改动变更单同通道

- 状态：部分实现（服务端审计中间件、变更单内核、AI 内容写入拦截与只读查询已落地；界面、回滚与高风险写全量强制待接）
- 需求：审批权限与操作留痕可追溯；AI 改动变更单写进既有审计 / 历史通道，不另建日志体系。
- 行为与验收：
  - 统一审计：`auditLog` 增结构化列（`actorType` / `actorId` / `runId` / `action` /
    `objectType` / `objectId` / `projectId` / `before` / `after` / `outcome` / `changeRequestId`），
    旧事件与 `meta` 保持兼容。`authedProcedure` 的 mutation 中间件自动记录 actor、对象与字段级
    before/after（RBAC、run 五动作按事件名归类）；敏感输入脱敏、长文本截断；审计写入失败不阻塞主流程。
    production REST 保存与工坊纯 Node 桥同样落结构化审计；工坊 run 启动生成 `runId`，审批与变更单
    审计带 `runId`。
  - AI 内容变更单：自主 run 的剧本、角色、分镜、剧本改写与角色文本重做经 `writeAiContentPatch`
    写入 `changeRequest`；`stage` 模式先落 `pending`，批准前 `production` 保持旧值；`run.approve`
    （含工坊 MCP `controlRun("approve")`）批量批准当前 run 的 pending 变更并写入 production；
    驳回不改内容。`auto` 策略自动审批，同样保留 `change_requested` + `change_approved` 两条审计。
  - 只读与审批面：`audit.list` 可按项目 / 对象 / actor / runId / 事件筛选；`changeRequest.list /
    requestContent / approve / reject` 提供人工提案、查询与审批入口。
  - 尚未完成（保持部分实现）：变更单回滚接口、界面入口、删除项目 / 覆盖定稿等高风险人工写强制走
    变更单；工坊 MCP 直接写内容目前记入审计但未经变更单审批。
- 落点：`src/server/db/schema-llm.ts`、`schema-team.ts`、`drizzle/0031_audit_change_request.sql`、
  `src/server/lib/audit-core.ts`、`change-request-core.ts`、`change-request.ts`、`trpc-audit.ts`、
  `src/server/api/trpc.ts`、`src/server/api/routers/audit.ts`、`change-request.ts`、`run.ts`、
  `src/server/workshop/change-request.ts`、`production-bridge.ts`；
  用例 `src/server/api/routers/change-request.test.ts`、`src/server/agent/run-engine.test.ts`。

#### FR-TM-05 分享链接有效期 / 水印 / 下载权限

- 状态：部分实现（服务端分享签发 / 列表 / 撤销、公开预览水印与干净母版下载已落地；界面入口待接）
- 需求：分享链接可设有效期、水印与是否允许下载；能发一条带有效期与权限范围的链接，
  预览带水印，只有被授权的人能下载干净母版。
- 行为与验收：
  - 分享对象：`film`（成片 `finalVideo`）、`shot`（单镜 `videoPath`）、`review_package`
    （按项目构建评审包 zip）。评审包只支持 `download` 权限档，不提供视频预览。
  - 权限档：`view`（只预览，强制开启水印）与 `download`（可预览 + 下载干净母版；
    预览是否加水印可选，默认开启；母版始终不被改写）。`view` 档访问下载端点返回 403
    `download_not_allowed`，响应不回吐母版地址。
  - 有效期与吊销：默认 24 小时，允许 5 分钟 ~ 30 天；令牌为 HMAC-SHA256 无状态签名，
    每次访问验签并查 `shareLink` 行确认吊销 / 过期 / 配置一致。过期或已撤销返回 410，
    签名错误 / 配置不一致返回 403，对象缺失返回 404。
  - 预览水印：预览档经 ffmpeg `drawtext` 烧录「仅限预览 · 被分享者标识 · 生成时间 · 有效期至 …」，
    按对象文件 mtime / size 缓存在产物根下的 `share/<shareId>/` 目录；预览响应支持 Range。
  - 下载：`download` 权限档才放行；视频按 Range 返回干净母版，评审包按需生成 zip；
    响应 `Cache-Control: private, no-store`。
  - 限流与审计：`/share/<token>`、预览、下载走既有端点限流（独立桶 `share-open` /
    `share-preview` / `share-download`）；签发、撤销、访问成功与拒绝分别写
    `share_created` / `share_revoked` / `share_accessed` / `share_denied`，
    审计配置快照（`permission` / `watermark` / `recipient` / `expiresAt` / `objectType` / `objectId`）
    与分享侧读数一致。成功访问记账按「链接 + 动作」在 30s 窗口内节流：一次访问只写一条
    `share_accessed`、只刷新一次 `lastAccessedAt`，播放器按 Range 连发的分段请求不重复记账；
    失败拒绝审计不受节流影响。管理面走 tRPC `share.create / list / revoke`，界面入口尚未接。
- 落点：`src/server/db/schema-team.ts`、`drizzle/0032_share_link.sql`、`src/lib/share-token/token.ts`、
  `watermark.ts`、`src/server/lib/share-service.ts`、`share-access.ts`、`share-target.ts`、`share-http.ts`、
  `file-stream-response.ts`、`src/server/share/share-preview.ts`、
  `src/server/review-package/build-review-package.ts`、`src/server/api/routers/share.ts`、
  `src/app/share/[token]/route.ts`、`src/app/api/share/[token]/{preview,download}/route.ts`；
  用例 `tests/share-token.test.ts`、`tests/share-links.test.ts`。

#### FR-TM-06 共享存储与项目包导入导出

- 状态：部分实现（存储根可配置、初始化标记、`previousRoots` 只读回退、一次性迁移与启动预检已落地；CAS 资产库与项目包 v2 去重已落地；共享素材增量备份与恢复已落地；系列级权限隔离代码与对象级用例已落地；身份入口 / 角色管理界面、host 档与两台真实机器验收读数仍缺，不转已上线）
- 需求：项目包在 NAS / 共享存储上导入导出，资产去重、备份与权限隔离；换机器或多人协作时有共同的素材落点，同时不把云同步拉进本条。
- 行为与验收：
  - **存储根可配置范围（本机 / 挂载的 NAS）**：支持本机目录与操作系统已挂载的 NAS 路径（如 SMB / NFS 挂载点或 UNC 路径）；应用不内置网络协议客户端、不保存 NAS 凭据，挂载与共享权限由操作系统负责；云对象存储 / 云同步不在本条范围内。默认根仍为 `<appRoot>/generated`，解析优先级为 `COMFYAPP_GENERATED_ROOT` > `<appRoot>/data/storage.json`（`root` 与只读回退 `previousRoots`）> 默认根；`src/lib/media/output-paths.ts` 是唯一解析出口，`/api/generated/...` URL 前缀与既有布局不变。
  - **根校验与迁移**：新根需有初始化标记文件，拒绝直接写入任意非空未标记目录；写入采用同目录临时文件 + 原子 rename；新产物只写主根，`artifactDiskPath` 在主根缺失时按 `previousRoots` 只读回退，旧产物仍可读；切换根通过 copy → 校验 → 原子切换配置 → 旧根保留只读，中断不切主根、重跑幂等。启动预检（launcher 起服务前）必须验证挂载存在、目录可读可写、支持原子 rename 与剩余空间，失败即阻断启动并给出配置回退出口，不静默回落本机；预检项同批登记 `docs/standards/launch-and-build.md`。
  - **内容寻址与去重（CAS）**：长期素材（资产库、角色库、参考素材库、项目包导入资产）统一写入 `<storageRoot>/objects/sha256/<前两位>/<完整 sha256>`，逻辑地址为 `/api/generated/objects/sha256/<前两位>/<完整 sha256>`，项目 / 资产记录只持哈希引用；`asset-store.ts` 是唯一入库入口，不再双写旧的 `assets/<assetId>/` 目录，不新增第二套素材库；任务临时产物保留现有任务目录，在入库 / 导出时转 CAS。写入先写同目录临时文件再原子 rename，命中已有同哈希 blob 直接复用（已有对象不覆盖，校验不符明确报错）；删除资产只删逻辑引用、不立即删共享 blob，物理清理只走显式维护性 GC（需无其他机器引用或处于单写维护模式）。
  - **项目包导入导出**：复用 FR-TM-02 项目包结构（`manifest.json` / `project.json` / `production.json` / `assets/`）并升为 v2：`manifest.assets[]` 逐项记录 `sha256` / `size`，`manifest.files[]` 覆盖 `project.json` / `production.json` 等全部清单文件，完整性校验拒绝缺件、哈希 / 大小不符与未登记文件并逐条指出文件；导出前自检，导入逐项核对清单与哈希，缺件 / 哈希不符逐条明说并拒绝；兼容 v1 旧包（导入时现算哈希）；导入的每个资产先经 `asset-store.ts` 入 CAS 再建引用，命中已有 blob 复用，不复制到项目目录、不覆盖原项目与原产物。
  - **备份**：在现有数据库与应用数据备份之上增加 CAS 素材增量备份：备份目标维护 `backups/objects/sha256/...` 共享对象库，每次快照只复制备份库中缺失的 blob，并写数据库快照、应用数据与带哈希清单的 `manifest.json`（记录每个 blob 的 `sha256` / `size`、快照时间与完整性摘要）；所有产物先写同目录临时文件再原子 rename，任一步失败回滚已发布产物、不留半成品快照，中断后重跑只补缺失部分。同时把 `generated/` 下非 CAS 的任务产物 / 成片 / 素材按内容哈希纳入同一个对象库，`manifest.artifacts` 记「相对存储根的路径 → `sha256` + `size`」，恢复时按清单写回存储根。恢复前校验数据库完整性、清单与备份库 blob，现有且哈希一致的对象跳过、缺失或损坏的回填并校验哈希，失败保留当前库与明确原因；恢复完成后回扫库里引用的产物，缺失的数量写进启动日志与恢复读数（设置页「恢复备份」区），不当作恢复成功；轮转只删旧快照的 DB / 应用数据 / 元数据，未被任何快照引用的 blob（含只被 `artifacts` 引用的）延迟到显式清理释放。
  - **权限隔离粒度**：物理隔离按团队 / 工作副本单位——每个团队在共享存储上有独立存储根目录，由操作系统共享权限隔离，不共用同一根；根内应用授权以**系列（series）**为最小单位，未归属系列的独立项目按自身项目命名空间；复用 FR-TM-03 `rbac-enforce` 对象归属链与六角色矩阵、FR-TM-04 审计通道（越权写 `permission_denied`），不新增 team 表。读取 / 导出 / 分享 / 项目包导入取素材前统一过权限，不能通过 URL、哈希或项目包读取其他系列 / 团队产物。
  - **权限隔离实现进度（应用层）**：`src/server/lib/storage-authz.ts` 统一解析产物归属链（系列 / 季 / 集 / 项目 / 制作数据 / 资产 / 镜头 / 角色 / 任务 / 成片），复用 `rbac-enforce` 的角色决策；`/api/generated/[...path]`、评审包与项目包导出 / 导入、分享创建与分享目标解析均先校验权限，越权或跨系列引用写 `permission_denied` 审计并拒绝；无 teamMember 记录时仅对象归属人放行，跨用户读取不再走单用户直通路径。资产面同步加固：项目档列表 / 目录树 / 重命名缺 `projectId` 一律拒绝、查询与目录前缀改写按 `projectId` 收窄、子目录路径统一规范化校验；删除资产只删逻辑引用，弹窗文案按 CAS 口径说明，物理清理新增维护脚本 `scripts/db/cas-gc.mjs`（`pnpm db:cas-gc` 默认只读巡检全库引用，`--delete` 才删除无引用孤儿对象，删前重扫引用集，幂等）。用例：`src/server/lib/storage-authz.test.ts`、`src/app/api/generated/[...path]/route.test.ts`、`src/server/api/routers/review-package.test.ts`、`tests/share-links.test.ts`、`src/server/api/routers/asset-scope.test.ts`、`tests/db-cas-gc.test.ts`。
  - **多机验收缺口（未完成）**：本机没有真实 SMB / NFS / NAS 与 macOS 挂载环境，尚未取得两台真实机器指向同一根时的导入 / 继续生成耗时、重复素材占用差值、并发写入与断网恢复读数；也未验证 Windows SMB / Linux NFS / macOS SMB 三平台挂载能力矩阵。补齐前不得把本条标为已上线（整体仍是部分实现）。
  - **数据库位置**：本机 SQLite 与 `data/` 仍留在各自机器，共享根只放产物与 CAS 对象；NAS 与去重模型评估已确认（结论见 [team-architecture-roadmap.md](../team-architecture-roadmap.md) §4.2.1）：SQLite / `data/` 仅限本机本地文件系统，禁止放 SMB / NFS / UNC 共享根，跨机共享只走不可变 CAS 对象与项目包。两台机器指向同一挂载根时，项目包在另一台导入后可继续生成且相同素材不重复占空间。
  - **实施拆分与前置**：阶段 ② 的身份入口、RBAC、审计与分享落地（含角色管理界面）、host 档落地并具备真实多机环境后，按「NAS 限制与去重模型评估」→「存储根可配置与启动预检」→「CAS 资产库与项目包去重」→「素材增量备份」→「权限隔离与多机验收」实施；子单逐项登记在路线图 §4.2 与当前工单下。最后一项取得两台真实机器的共享一致性、耗时、占用与失败重试读数后才升级为已上线，单机模拟不算完成。
- 落点：`docs/product/team-architecture-roadmap.md` §4.2（规格摘要与拆单）；实施落点为 `src/lib/media/output-paths.ts`、`src/lib/media/asset-store.ts`、`src/lib/review-package/project-package.ts`、`scripts/launcher-core/**`、`scripts/db/{db-backup-core,app-data-backup}.mjs`、`src/lib/auth/rbac.ts`、`src/server/lib/rbac-enforce.ts`。

#### FR-TM-07 Render Farm 与 FR-QE-02 演进关系

- 状态：部分实现（地基已落地：节点注册与心跳、任务优先级、领活配额、run 执行窗口、
  低清→高清两档、按节点实测速率的成本估算；真实多机验收读数未取得前不转「已上线」，
  单机模拟不算完成）
- 需求：节点池 / 多 GPU / 优先级 / 配额 / 夜间批量 / 低清→高清 / 成本估算。
- 行为与验收：
  - **复用宿主契约，不另写调度器**：farm 只扩展 FR-QE-02 的 `task` 表与 host 领取链；
    节点不改项目数据模型，仍按任务表 `claimedBy='host'` 领取、由同一份
    `executor-dispatch.ts` 提交，不引入第二套队列/渲染器。
  - **节点注册、心跳与能力**：`renderNode` 表以稳定节点 id 为主键，记录名称、
    能力（`gpuCount` / `vramMb` / `models` / `maxConcurrency`）与实测速率
    （`gpuSecondsPerImage` / `gpuSecondsPerVideo` / `apiCallsPerGeneration`）；宿主每次心跳
    落一次 upsert（`lastSeenAt`），默认 30 秒未见心跳视为离线。节点能力/速率来自
    宿主配置（`COMFYAPP_HOST_NODE_ID` / `COMFYAPP_HOST_CAPABILITIES` / `COMFYAPP_HOST_RATES`），
    离线节点不参与在线统计但仍保留历史。
  - **领活协议与优先级**：`task.priority` 为整数列（默认 0，越大越先领）；领取顺序
    为 `priority DESC → sortOrder ASC → createdAt ASC → id ASC`。领取仍是一条原子
    `UPDATE … WHERE id IN (SELECT … ORDER BY … LIMIT ?) RETURNING id`，两个宿主从
    同一张表领取不重不漏；配额判定用纯函数在领取前过滤候选，未通过的候选留在
    `QUEUED`（不失败、不丢弃）。
  - **配额口径**：可由 `renderFarmConfig` 单行表配置（tRPC `farm.setQuota`）：
    `maxActiveTotal`、`maxActiveByProject`（按项目 id）、`maxActiveByUser`（按用户 id）、
    `timeWindows`（时段内 `maxActive`）；只统计 `RUNNING` 任务。缺项 = 不限制。
    `src/lib/production/render-farm.ts` 纯函数先单测，仓储/派发只做取值与落用。
  - **夜间批量执行窗口**：`run.start` 可带 `executionWindow: { start, end, days? }`
    （本地时钟 `HH:MM`，`days` 为 0–6 的星期，支持跨午夜，`end` 开区间结束）；
    引擎在**付费动作前**判定窗口，窗口外停在同一审批停点状态机
    （`awaiting_approval`，原因写明窗口范围），窗口内 approve/继续可放行。
  - **低清 → 高清**：`run.start` 可设 `draftFirst: true`。草稿档先按草图预设
    （0.25M，保留比例）为所有镜头出低清草稿并落 `draftShotRev`；草稿齐后停在
    `awaiting_approval(stage=shots)`，用户批准镜头（`Shot.approved=true`）并 approve run
    后进入正式档：只对 `approved === true` 的镜头按正式画幅出高清图，未批准 / 驳回镜头
    跳过，不重复出已批准且 rev 未变的正式图；草稿失败不覆盖已有正式图。
  - **成本估算**：以 `cost-ledger.ts` 的 `estimateRunCost` 为唯一计价内核，按在线节点
    实测速率加权均值标定单次 GPU 秒 / API 调用次数；缺单价 / 无实测速率时如实落
    `null` 与 `unmeasured`（「没量到」），不冒充 0 元。读数落入 `run.farmSummary`
    并随 run 状态返回。
  - **验收**：① 用例证明两个宿主从同一张表领活不重不漏、高优先级先领；② 配额与
    执行窗口纯函数及引擎停点用例；③ 低清草稿 → 批准 → 高清正式只重出批准镜头；
    ④ 成本估算按节点速率标定并保留未量到项；⑤ 真实多机环境（节点数、并发、失败重试、
    端到端耗时、成本）读数补齐后状态才改「已上线」。
- 落点：`src/lib/production/render-farm.ts`、`src/lib/core/repository-render-farm.ts`、
  `src/lib/core/repository-task-impl-queue-scan.ts`、`src/lib/comfyui/executor-dispatch.ts`、
  `src/lib/production/run-normalize.ts`、`src/lib/production/run-types.ts`、
  `src/server/agent/run-engine-tick.ts`、`src/server/agent/run-images.ts`、
  `src/server/api/routers/farm.ts`、`scripts/executor-host.mjs`、`src/server/db/schema-render-farm.ts`、
  `docs/product/team-architecture-roadmap.md` §5；真实多机验收单另立。
