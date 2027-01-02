# 14. 集成（FR-MC）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.14 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-MC-01 工坊 MCP

- 状态：已上线（会话与界面共享同一份 production；stdio / http 双入口有真实进程冒烟判据）
- 需求：外部 AI 客户端可经 MCP 端到端指挥工坊创作；工具清单以 `docs/workshop-mcp.md` 为唯一出处（不在这里写死数字）
  （会话 / 元信息 / 剧本 / 角色 / 分镜 / 生图 / 视频 / 合成 / 绑工作流 / 分析 / 状态 / 音频 / 系列与资产目录 / codefilm）。
- 目录发现（ISSUE 7632）：新增 `workshop_list_workflows(kind)`（`image` / `video` / `tts` /
  `lipsync`，返回 `id` / 名称 / 模型（主模型与模型清单）/ 参考口数 / 任务类型与可用模式）与
  `workshop_list_skills`（风格与技能 slug 目录，两者共用 skill slug，支持可选 `category` / `q`）；
  `workshop_list_voices` 增加 `voiceCatalog`（从 TTS 工作流 IO 音色枚举汇总 `{ id, name, workflowIds }`）；
  所有要求 id 的入参 `.describe()` 写明取自哪个目录工具，目录读取失败如实报错（`workshop_list_voices`
  在无媒体执行器时返回可行动错误，不再回落空数组）；`workshop_list_voices.ttsWorkflows` 与
  `workshop_list_workflows(kind="tts")` 共用 `isTtsWorkflowRow` 判据。
- 系列与资产目录面（ISSUE 7038）：`workshop_list_series` / `workshop_create_series` /
  `workshop_list_episodes` / `workshop_create_episode` / `workshop_list_series_assets` /
  `workshop_create_series_asset` / `workshop_link_series_asset` / `workshop_unlink_series_asset` /
  `workshop_promote_character_to_series` / `workshop_list_assets` / `workshop_add_to_asset_library`；
  `workshop_create_session` 与 `run.start`（含 `workshop_run_to_next_stop`）接受 `episodeId`
  把项目挂到集；`workshop_set_meta` 可写 `visualBible` / `negativeExtra`，重算角色与镜头提示词并
  并入生图 / 生视频 / 成片提示词，项目挂集时同步落系列级 `kind=style` 资产；`list_assets` /
  `add_to_asset_library` 读写的即界面资产库同一张表。
- 音频面：角色 `voiceId` 绑定音色（缺省回落 `voice.timbre`），新增
  `workshop_list_voices` / `workshop_set_shot_audio` / `workshop_upload_audio` /
  `workshop_set_bgm` / `workshop_set_subtitles`；逐镜 TTS 复用工作流库任务链并回写
  `shot.audioUrl`；会话级 BGM / 字幕配置落 `data/workshop-audio/<sessionId>.json`；
  `workshop_compose_final` 接受 `audio { dialogue, bgm, loudnorm }`（BGM 缺省沿用会话设置），
  合成后黑帧 / 冻结 / 静音观感自检读数随回包 `audit` 返回。
- 视觉面：`workshop_get_image` 按 `sessionId + shotId` / `sessionId + characterId` / `url`
  读取图片并回 MCP `image` 内容块（base64 + mimeType，默认最长边降采样到 1024）；`workshop_generate_image`
  支持 `returnImage: true` 单镜同步取回 image 块；ComfyUI 产物与首帧/定妆照引用统一为可取回的应用产物地址
  （`/api/generated/...`，回包引用可被 `new URL()` 解析）。
- 错误出口：三族 MCP 工具失败统一经 `src/server/mcp/mcp-tool-errors.ts`
  收口——回包一律 `isError: true` + JSON `{ code, error, ...原字段 }`；`error` 沿 `cause`
  取最底层原因并脱敏 SQL / 绑定参数，`code` 覆盖 `DB_SCHEMA_STALE` / `DB_QUERY_FAILED` /
  `LLM_NOT_CONFIGURED` / `NOT_FOUND` / `VALIDATION` / `EXECUTOR_UNAVAILABLE` / `CONFLICT` /
  `EXECUTION_FAILED`；每次失败落 `logger.error`；批量失败逐项保留执行器原始错误，取消失败与会话
  不存在的媒体 failed 载荷均带原因；SDK 入参校验失败同形返回 `VALIDATION`。
- 工具 annotations：`tools/list` 的每个工具都带 `annotations`（`readOnlyHint` / `destructiveHint` /
  `idempotentHint` 均为 boolean），常量与类型收口在 `src/server/mcp/mcp-tool-annotations.ts`；
  纯读工具标只读，删除 / 整幅覆盖 / `force` 重生成 / 取消与 run 控制标破坏性并在描述中写明覆盖、
  不可恢复与绑定项目范围；`src/server/mcp/workshop-mcp-inventory.test.ts` 经真实 `tools/list`
  对账只读与破坏性集合、要求每个工具都带完整 annotations，新增工具漏标即红。
- 写侧默认值：`workshop_set_characters` / `workshop_set_storyboard` 条目缺 `id` 时由服务端分配唯一
  `char_` / `shot_` 前缀 id（传已有 id 保持覆盖该条语义），分镜缺 `index` 时按数组顺序补 1..N
  （显式值保留，不要求从 1 连续）；入参 schema 的 `.describe()` 写明 id / index 语义，工具描述附
  最小可用条目示例；`src/server/mcp/workshop-mcp.test.ts` 经真实 `tools/list` 与 `callTool`
  判据，调用方无需也不应自造 id。
- 写面与单条 patch（ISSUE 7631）：整幅覆盖的写侧 schema 剥离服务端自有 / 产出字段（镜头
  `status` / `taskId` / `imageUrl` / `audioUrl` / `approved` / `review` / `videoQC` / `previewUrl` /
  `clipStatus` / `clipUrl` / `videoVia` / `lipSyncNotice` / `reworkHistory` / `clipTaskId`，角色
  `rev` / `humanVerdict` / `portraitUrl` / `performanceUrl` / `performanceFrameUrl` /
  `threeViewUrl` / `review` / `portraitReview` / `threeViewReview`；`portraits` 可显式写入候选参考图，省略时按旧记录保留），同 id 覆盖按旧数组回填保留
  媒体状态与评审 / 审批 / 重试账，新镜头默认 `status: "idle"`；新增 `workshop_patch_shot` /
  `workshop_patch_character`（按 `shotId` / `characterId` 局部更新，只改 `patch` 中显式创作字段，
  未给出字段与服务端状态保持不变；改 `description` / `shotType` / `characterIds` 清 `prompt` 覆盖，
  非空 `prompt` 置覆盖）；`set_characters` / `set_storyboard` 与两条 patch 写入前校验重复角色 id、
  重复镜头 id / 重复 index、悬空 `characterIds` / `sceneId`，不通过回 `VALIDATION` 错误且不落库；
  `workshop_set_*` 描述与 `destructiveHint` 写明整幅覆盖 / 省略即移除。回归用例：
  `src/server/workshop/orchestrator-write.test.ts` 覆盖同 id 回填、校验拒收与 patch 局部更新，
  `workshop-mcp.test.ts` 判默认读摘要（含 `description` 等创作字段）与写侧字段剥离。
- 行为与验收：两个 transport（stdio / http，`pnpm mcp:stdio` /
  `pnpm mcp:http`）；**只可达本机回环**；HTTP origin 逐条登记
  （`MCP_HTTP_ALLOWED_ORIGINS`，不做通配）。**调用方身份（同机多 AI 协同）**：HTTP 入口读
  `x-comfy-agent` 请求头、stdio 入口读 `COMFYAPP_AGENT_ID` 环境变量，归一化后带入本次请求：
  桥写审计 `actorId = agent:<名>` / `meta.agent = <名>`（不带时保持 `workshop-bridge`），
  含控制字符的头被 400 拒收，工具失败回包 / 冲突提示带 `[agent:<名>]` 前缀。会话绑定界面项目
  （`workshop_create_session` 可带 `projectId` 绑既有项目，缺省新建一对
  project + production 行；新建时 `title` / `type` / `tone` / `logline` 一并落
  production，绑既有项目按 patch 语义只改显式给出的字段；`type` 不在词表时
  `create_session` / `set_meta` 均报错）：**同一份 production**——AI 写入界面刷新即见、
  界面改动 AI 下一次 `workshop_get_session` 就能读到；桥之前的遗留会话
  首次写时桥接，只读不写的保持原样。`workshop_get_run_status` 的 run 读取同样走桥的
  `workshopDb`（只读写 `run` 列，不碰内容列）；MCP 是纯 Node 宿主，静态可达面内不许出现
  `import "server-only"`（由 `tests/lib-node-only-declarations.test.ts` 判），两个入口的
  `initialize + tools/list` 由 `tests/mcp-entry-smoke.test.ts` 起真子进程判。
- 三阶段创作上下文：`workshop_generate_script` / `workshop_extract_characters` /
  `workshop_build_storyboard` 的 LLM 入参统一带视觉圣经（角色识别色、场景、时段、禁止项）、
  额外负面清单与已有角色卡，冲突时以圣经为准；剧本标题统一为会话标题；回包带
  `visualBibleConflicts` 列出剧本 / 角色卡 / 镜头提示词与圣经识别色不一致处；同一上下文也接入
  自主 run 与界面剧本 / 角色 / 分镜提取通道。
- 落点：`src/server/mcp/workshop-mcp.ts`、`src/server/mcp/workshop-patch-tools.ts`、
  `src/server/mcp/mcp-tool-errors.ts`、
  `src/server/mcp/workshop-catalog-tools.ts`、`src/server/api/workshop-catalog-executor.ts`、
  `src/server/workshop/production-bridge.ts`（桥）、`src/server/workshop/write-validation.ts`、
  `src/server/workshop/orchestrator-write.ts`、`src/lib/workshop/write-input.ts`、
  `tools/workshop-mcp-stdio.ts`、`tools/workshop-mcp-http.ts`、`docs/workshop-mcp.md`

#### FR-MC-02 comfyapp:// 深链

- 状态：已上线
- 需求：经 `comfyapp://open?path=<产物目录>` 打开产物目录；未装协议助手时
  给可执行提示，不静默失败。
- 行为与验收：URL 由服务端产生（`task.openFolder`）；助手探测有判据
  （导航后 2s 内页面失焦视为 OS 已接管，否则提示安装）；
  注册入口跨平台（`register-comfyapp-protocol.ps1` /
  `install-comfyapp-helper.ps1` / `api/helper/{install,status}`）。
  审计结论（台账原 P3 卫生「helper 需单独审计」已据此划掉）：helper 只认
  `comfyapp://open?path=`，`GetFullPath` 归一后限定落在 `<root>\generated`
  （多检出共享产物根 `COMFYAPP_GENERATED_ROOT` 与 TS 侧 `generatedRoot()` 同形），
  越界即拒；白名单根与 `generatedRoot()` 的跨语言配对由
  `tests/artifact-layout-single-source.test.ts` 守着。
- 落点：`src/lib/external-open.ts`、
  `src/server/api/routers/task.ts`（`openFolder`）

#### FR-MC-03 revealPath（系统文件管理器打开）

- 状态：已上线
- 需求：在系统文件管理器里揭示产物目录；有闸门（路径存在 + 在检出目录内）。
- 行为与验收：队列面板等处的「打开目录」走它（未装协议助手时也有确定行为）；
  越界路径拒绝并说明。
- 落点：`src/server/api/routers/setting.ts`（`revealPath`）、
  `src/lib/history-detail-actions.ts`

#### FR-MC-04 应用更新端到端

- 状态：**已上线** —— 官方发布与自动更新仅支持 Windows（`bundle.targets` 为 `nsis` + `msi`，发布 workflow 只跑 `windows-2022`，更新清单只收 Windows NSIS / MSI；Linux 本地构建需显式 `--bundles deb,rpm,appimage` 且不进入发布或更新通道）；检查 / 下载 / 安装 / 重启链路在 `app-update-client.ts`（三出口 + 壳侧插件已注册 + 设置页入口），更新通道已配置（`src-tauri/tauri.conf.json` 的 `plugins.updater` 指向 GitHub 镜像 nightly Release 的 `latest.json`，minisign 公钥与 `requireSignedVersion` 在场，`bundle.createUpdaterArtifacts=true`）；发布 workflow 在有 `TAURI_SIGNING_PRIVATE_KEY` secret 时产出安装包 `.sig` 并生成 / 上传 `latest.json`，缺 secret 时直接失败，拒绝以未签名产物覆盖 nightly 更新资产；已签名发布前由 `scripts/build/release-version.mjs` 基于上次 `latest.json` 自动递增 patch 并同步三处版本号，保证定期发布的新包可被客户端识别为更新。
- 需求：应用可检查更新并完成下载 / 安装 / 重启；更新通道缺件时如实说明「未配置」。
- 行为与验收：① 检查（手动快捷键 + 自动开关，本地读数）与自更新客户端可用；
  ② 更新清单指向 HTTPS 地址，公钥为有效 minisign 公钥，`requireSignedVersion` 防版本错配；
  ③ `scripts/build/update-manifest.mjs` 从带 `.sig` 的 NSIS / MSI 安装包生成静态清单
  （`windows-x86_64-nsis` / `windows-x86_64-msi` + `windows-x86_64` 兜底），缺 `.sig` 或缺安装包时报错不产半份清单；
  ④ 空端点时 2.14.1 插件抛 `EmptyEndpoints`，客户端显示「更新通道未配置」而非「已是最新版本」；
  ⑤ 发布管理员持 minisign 私钥（本地标准落点 `~/.tauri/comfyapp.key`，只进 GitHub Actions secret，
  不入库 / 不落日志）；轮换需用旧私钥签一版带新公钥的桥接包后再切新密钥；
  ⑥ 自动回滚：安装更新前备份完整安装载荷（主可执行文件 + node sidecar + static/）并写带文件大小 / SHA-256 的备份清单与 pending；回滚点准备失败默认阻断安装，用户明确确认后才可继续，继续后警告在界面可见并持久化到下次启动，设置页展示完整的安装结果/警告文案，重启以「重启应用」按钮语义为准；新版本在 `run()` 早期（`Builder::build` 之前）计入启动尝试，连续启动达到失败阈值时由 Windows helper 恢复整份载荷并逐文件校验，回执确认恢复成功后才清除 pending，失败时保留 pending 供下次重试；状态文件原子写入，损坏文件隔离并留下诊断；页面壳挂载不再直接视为健康，前端需等待核心服务 `/api/health` 返回 200 且 `status=ok` 并经过观察期再次确认后才调用健康标记；清除前校验当前版本与待确认目标版本（或回滚前版本 + 成功回执），确认健康后删除 `updater-backup/` 备份目录与残留临时目录；探测超时/失败保留 pending；安装失败仅确认仍是旧版本运行时才清除 pending；
  ⑦ 定期发布版本：`scripts/build/release-version.mjs` 首次用当前版本、之后基于上次 `latest.json` 递增 patch（人工按 D7 升 minor / major 时直接用新版本），发布前同步写入三处版本号。
- 落点：`src/lib/shell/app-update-client.ts`、`src-tauri/tauri.conf.json`、
  `src-tauri/tauri.updater-off.conf.json`、`src-tauri/src/updater_rollback.rs`、`scripts/build/update-manifest.mjs`、
  `scripts/build/release-version.mjs`、`.github/workflows/package-desktop.yml`、
  `docs/guides/PRODUCTION-GAPS.md`（P0-2 / F9）

#### FR-MC-05 应用内运行反馈

- 状态：已上线
- 需求：底部状态栏有「反馈」按钮，点开一个界面填写问题描述、附加截图；
  一键把描述 / 截图 / 运行日志诊断包收成一份本机反馈包，并生成预填好的
  Issue 标题与正文（复制即粘、打开仓库新建 Issue 页即提）。
- 表单两步（#6107，先元信息再自由文本）：第一步只问「问题发生在哪个界面 /
  哪类问题 / 严重度 / 能不能复现」（不选界面不能进第二步），第二步才是描述、
  截图与诊断包；元信息随草稿进正文的「## 问题定位」段（契约
  `FeedbackDraft.meta` 可缺省，带了就四字段齐全才收）。
- 行为与验收：① 入口在 `src/components/studio/panels/BrowserStatusBar.tsx` 第 4 区
  （与消息中心 / 日志同栏，全局常驻）；② 落盘由
  `POST /api/feedback/export` 负责，文件名服务端按时刻自造、绝不采用客户端
  文件名，图片走 PNG / JPG / WebP / GIF 白名单（svg 拒收），落点在
  `log/exports/feedback-<时刻>/`（`issue.md` + `images/` + 可选 `diagnostics/`），
  回绝对路径与相对路径（回归：`src/app/api/feedback/export/route.test.ts`）；
  ③ 预填正文由 `~/lib/feedback/feedback-contract` 一处生成（浏览器复制与服务端
  落盘读同一份），含问题描述 /（带了元信息时的）问题定位 / 环境 / 附件说明
  （回归：`src/lib/feedback/feedback-contract.test.ts`）；④ 桌包**不内置** CNB
  凭证（硬规则 17）：运行时探测环境里可执行的 `cnb` cli（身份取进程
  `CNB_TOKEN` 或本机 `cnb login` 登录态），可用则「提交到仓库」一键建单并把
  `images/` / `diagnostics/` 上传到该 Issue 的附件评论（`POST /api/feedback/publish`，
  只收服务端自造的包名、拒路径遍历；回归：`src/app/api/feedback/publish/route.test.ts`、
  `src/server/feedback/cnb-cli.test.ts`）；不可用或失败一律保留「复制正文 +
  `setting.openExternal` 打开新建 Issue 页」回退，每格都有可见出口（硬规则 4）。
- 落点：`src/components/feedback/`（按钮 / 弹窗 / controller hook）、
  `src/lib/feedback/`（契约 + 网络层）、`src/app/api/feedback/export/route.ts`、
  `src/app/api/feedback/publish/route.ts`、`src/server/feedback/cnb-cli.ts`
