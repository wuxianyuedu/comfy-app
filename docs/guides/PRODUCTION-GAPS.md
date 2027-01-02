# 生产级缺口清单(Production Gaps)

> 2026-08-30 全库审查(结构/类型/测试/安全/规范)沉淀的未竟事项。
> 每项含优先级与建议路径。完成一项划掉一项。
>
> **巡检约定**：本清单每季度按 [docs/README.md §7](../../README.md) 的季度巡检流程逐条复核，
> 已完成项勾掉、过时项改写成现状或删除、仍开放项保留并指向承接它的 Issue。
> 上次巡检：2026-10-10（ISSUE #1611 阶段三：把卡在密钥 / 账号 / 证书上的四条 P0
> 改写成「等外部输入（等什么）」；纠正一处台账漂移 —— 阶段计划表里的「自动备份」
> 在本文档是 P1 段的 D6、不是 P0；**D6 拍板「口径照建议默认」并已落地** ——
> 备份只在 `--force` 同步之前自动做一档、最近 3 份落 `data/backups/`、恢复只登记
> 而换文件在下次启动；同时纠正它原文里一处运行时不存在的方案
> （better-sqlite3 的 `backup()` → `VACUUM INTO`）。
> 差异表见 `docs/README.md` §8.7 本轮条目与该笔 PR 描述；上一轮为 2026-09-27
> 七维审计台账，原 2026-08-30 台账条目均已闭环或流程化保留）。
> **触发式复核 2026-10-13（ISSUE #1811 收尾复审，§8.2 第三条：脚本被删/改名时当次同步）**：
> ISSUE #1811 逐条翻硬闸之后，F6 那条记的「UI 复用棘轮 78 条存量违规」与它点的
> `scripts/gates/.ui-primitives-baseline.json:18` 双双过期（现读数 `total: 0` / `rules: {}`，
> 行号早已不存在），F6 已就地改写成现值；E5 那一段记的「余两格按名登记」也已随之处置完
> （一格随 R5 翻闸、一格进 `RETIRED_RATCHETS`），E5 正文当时已写明，未改。
> **触发式复核 2026-11-21（ISSUE #4312，§8.2「事实被改动时当次同步」）**：
> C1 原证据「全仓 renovate/dependabot/audit/sbom = 0」已过期 —— 依赖漏洞扫描与自动提单
> （GitHub 镜像仓 Dependabot + CodeQL、每日 triage 档自动建 CNB 单）已在场，C1 就地改写为
> 「扫描与自动提单已在场；license 合规 / SBOM / 自动升级仍缺」，证据见条目。
> **触发式复核 2026-12-21（台账自身漂移那一单：`eslint.config.js` 已删、5 条「开放」已不符、未勾项无承接单）**：
> ① 把仍指向已删 `eslint.config.js` 的叙述与证据全部改到 oxlint 判决面（`oxlint.parity.config.mjs`
> 与其拆件），`no-restricted-syntax` 那条的「拿 eslint 自带 `Linter` 验」改写成 oxlint 探针
> （`tests/helpers/oxlint-probe.ts`）；② 逐条复算 38 条未勾项：已不符的勾掉或改写现值，
> 仍成立的挂承接单（每条一句话 + 单号，细节搬进单子里，台账不再承载第二份真值）；
> ③ 钉死项（`minimumReleaseAge` / `allowBuilds` / `next.config.js` 的
> `experimental.useTypeScriptCli`）在条目里点明「动它前先读规范 §6 并给理由」；
> ④ 补收灰度项：功能目录里状态为灰度 / 计划中的需求（执行器 host 档等）在下方新增一节索引。

## P0 — 安全/正确性

- ~~`task.cancel` 越权(任意用户可取消他人任务)~~ **已修复**(08669df,含回归测试)。
- ~~`scripts/parse_custom_nodes.py` 与 `src/generated/` 不在仓库~~ **已解决**:
  - 解析器本身在仓库:`scripts/parse_custom_nodes.py`(`git ls-files` 可见);
  - `src/generated/` 是**构建产物**(`.gitignore:82` 明确忽略),由构建期生成,
    不需要入库——原条目把「产物不入库」误判成缺口。custom-nodes 路由的
    spawn 路径与优雅降级保留现状。
- ~~LLM `provider` 字段:garbage 值静默回退 local 并覆盖 DB 的 remote 配置~~
  **已解决**(ISSUE #309 P0 批次):`src/server/api/routers/llm.ts:34,75` 收紧为
  `z.enum(["local", "remote"])`,垃圾值在校验层被拒;历史遗留的默认值由
  `schema.ts` 的 `provider` 列默认 `"local"` 承接,不再有静默改写。

## P1 — 测试覆盖爬坡(商业级下限)

- [x] ReactFlow Provider 包装方案落地(tests/helpers/react-flow.tsx)+
      CanvasNode/FlowNode 渲染冒烟与折叠交互(7 用例)。表单/生成链路的深度
      行为测试(fetch/poll 生命周期)仍开放。
- [x] `CustomNodesSettings` 主组件拆分后行为测试:组件已按四层范式拆为容器 73 +
      视图 379 + hook 503 + 纯函数模块,并补齐逻辑层行为测试
      (`hooks/use-custom-nodes-settings.test.ts`,17 用例:失败路径必须有可见出口、
      打开才请求、解析收尾时序、派生分组计数)。
- [x] Playwright 框架 + 冒烟 E2E(`e2e/smoke.spec.ts`:login 渲染/Tab 切换、
      `/` 重定向 workspace)与核心链路 E2E(`e2e/critical-flows.spec.ts`,
      进 `@critical` 门禁)。命令:`pnpm test:e2e`(原记录写作 npm 形式,
      违反 AGENTS 硬规则 1「包管理只用 pnpm」,已于 2026-09-10 巡检修正)。
- [x] 覆盖率棘轮抬升:`src/lib/comfyui/**` 两批模块相继入榜,判断规则与
      调度判决被逐条断言: - `lifecycle.ts` 的判决表抽到纯函数模块 `lifecycle-derive.ts`(90% 硬门槛),
      `lifecycle.ts` 本体按实测值设门槛(45/60/45 + 分支 30); - 两条 sweeper(`reaper.ts` 70/60)与调度器(`executor-scheduler.ts` 70/50，**现名 `executor-dispatch.ts`** —— 两条派发循环在 2026-09-28 收成一条、旧文件已删)
      的判决矩阵测试落地后按实测值设门槛。
      新增 `comfyui/**` 模块的测试后,按同样方式把各自门槛加进 §11.7 棘轮表。

## P2 — 架构路线图(见 reviews/2026-08-30-canvasnode-review.md)

- [x] `canvas-types.ts` 收窄 `CanvasNodeData` 索引签名(ISSUE #320):拆成
      `StrictCanvasNodeData`(业务代码用,拼错字段名编译报错) +
      `CanvasNodeData = Strict & Record<string, unknown>`(仅 ReactFlow 类型参数
      位置)+ `asCanvasNodeData()` 单点收口;画布链路 `as unknown as` / `as never`
      清零;两处 Prisma Json 边界改为 Zod 校验。
- [x] `errorSuggestion` 正则规则表外置为数据(**已过时项,已改判为完成**)。
      规则表**已外置**到判据模块 `src/lib/comfyui/error-advice.ts`
      (`suggestForError()` + 形态表),画布节点错误面板
      (`ErrorPanel.tsx`) 只消费它。原条目按「未做」记录,复核后改判为已完成。
      **注册表触发式采纳(流程性约定,不是待办)**:下次新增节点 kind 时按
      `reviews/2026-08-30-canvasnode-review.md` 第二节执行顺序走。
      没有完成态、不需要承接单 —— 触发条件到了就照它执行。原先是 `- [ ]` 勾选项,
      但它既无完成态、也无单可挂,按「未勾项都要有承接单」的口径改成说明段。

- [x] **FR-QE-02 执行器 inline / host 两档（转正收口）**：桌包默认 host、显式
      `COMFY_EXECUTOR=inline` 回退，dev 仍默认 inline；宿主由监督者
      `scripts/launcher-core/executor-host-supervisor.mjs` 托管，退出即按退避重启并写重启
      读数，新宿主 boot 后 host 片 reaper 取消 60s 年龄门槛、按 promptId 向 ComfyUI 接管
      在飞 `RUNNING` 任务（成功恢复产物、失败落终态、仍在跑保持 RUNNING 逐拍复核），
      不降级回 inline；`pnpm check:executor-host-stability` 按三态出勤形状读最近 N 天
      宿主启动与 host 片任务收口（默认 3 天，退 2 未校验不算绿）。口径与落点见
      `docs/guide-executor-host.md`、`docs/standards/launch-and-build.md` §7.6。

## P3 — 卫生/规范执行

- [x] 文件级 `no-explicit-any` 头 59 → 0(895f99c 等)。
- [x] 未使用/单规则可修的 eslint-disable 头清理(5355a2b)。
- [x] lint warning 清零:全库 `eslint . --max-warnings 0` 退出码 0(零错误
      零警告)。**本地 pre-commit 此前只判「无 error」而 CI 判零警告,口径不一致
      ——warning 能在本地进历史、到 CI 才被拦下(复核返工)。**已把 pre-commit
      对齐为零警告口径(ISSUE #322);剩余行内 disable 全部带可核验理由
      (exhaustive-deps 按三分类法逐条判定,prefer-nullish 属「伪建议」类:
      空串在服务端反序列化产物里表示「没有值」,`??` 会改语义)。
- [x] `CustomNodesSettings` 主组件进一步拆分(见 P1 对应条目,容器 73 行)。
- [x] `DynamicWorkflowForm` 已拆为四层(容器 44 + 视图 249 + hook 261 + 纯函数
      105),并补齐逻辑层行为测试(30 用例:行归属、多模式可见性、拖拽重排、
      图片上传、默认值刷新口径,见 ISSUE #319)。`CustomNodesSettings` 同批拆分
      与测试见 ISSUE #318。
- [x] `components/model/ModelLibrary.tsx`（原文写成 kebab 的 `model-library.tsx`，两处都是 PascalCase）与 `studio/ModelLibrary.tsx`
      语义撞车的处置(原条目「确认两者职责或合并」)。
      **结论:确认职责,不合并**——两者服务不同路由、各自独立握手: - `components/model/ModelLibrary.tsx` 服务 `/models` 独立页
      (`app/(main)/models/page.tsx` 唯一消费方),面向「模型卡片库」浏览; - `components/studio/ModelLibrary.tsx` 服务 `/workspace` 工作室内页签
      (`app/workspace/page.tsx` 经 `studio/index.ts` 动态导入),面向
      「本机 ComfyUI 可用模型按扫描目录分类」。
      两者已各自按规范 §17 四层范式拆分,逻辑分别落在各自的
      `hooks/use-model-library.ts`,消费方互不交叉,无需合并。
      治理记录见 `docs/standards/17-UI与逻辑分离.md` §17.6.2。
      **2026-10-26 更新(ISSUE #2424)**:上述「不合并」的定性被推翻 ——
      浏览版(`components/model/**`,服务 `/models`)退役删除,路由页改挂
      `studio/ModelLibrary`,模型库从此只有一份实现。本条历史记录保留作来龙去脉。

## 2026-09-27 全库商业级差距审计（新增台账）

> 七维审计（安全 / 供应链 / 发布运维 / 可观测 / 测试工程 / 产品化 / 桌面壳）沉淀的未竟事项。
> 与上方 2026-08-30 台账相互独立、并列勾销；原 P0 三项已闭环，本轮 P0 为新增阻塞项。
> 每条含优先级、证据路径与建议路径；完成一项划掉一项。上轮巡检：2026-09-27；
> A 系列逐条复算：2026-09-30（见 P1 段首）。

### P0 — 缺了就不算「已发布产品」（阻塞发布）

> **分档（2026-10-10）：「等外部输入」四条 + 两条不同类。** 本段 6 条里
> **P0-3 / P0-4 / P0-6 是真「等外部输入」**（P0-2 配置已落地，见下条）—— 代码那一侧已就位或半就位，
> 缺的是我们拿不到的密钥、账号与证书。它们**不按「我们没开工」读**：每条都写明
> 「等什么」与「给到之后我做什么」，拿到输入那天是**接线**、不是从零开始。
> **进展（2026-12-26）**：P0-3（DSN）、P0-4（release / source map）与 D4（用户上下文补零 PII 的 `run_id` 关联；离线缓冲判为取舍、非缺口）均已收口，剩 P0-2 / P0-6 仍等外部输入。
> 另两条不同类：**P0-1（CI）** 不是缺输入，是**额度与策略**（#623 已判：出路是
> 13 §13.5.25 的按需召唤 —— 不 `@` 就不花核时，且 `tests/no-platform-ci-config.test.ts`
> 守着「不许悄悄补回一份自动触发的配置」）；**P0-5（版本化迁移）已收**（#1624）。
> 这条分档同时纠正一处**台账漂移**：阶段计划（#1611）那张表把这 6 条记成了
> 「更新 / 崩溃 / sourcemap / migrate / 签名 / 自动备份」，与本文档实际条目对不上
> —— **「自动备份」在本文档里是 P1 段的 D6，不是 P0**；CI 那条反被表漏掉。
> 现按实际条目归位，D6 那条下方已注明这处修正。

- [x] **P0-1 CI 流水线 —— 已闭环（ISSUE #1959）**：缺口曾经是「**免费额度用不起**」（#623 实测：`cpus: 8` 下一次 PR 近 1 核时，160 核时/月几十次 PR 就见底），而根组织后来接入了**自托管构建节点**——官方文档写明自托管 Runner 走宿主机、**不参与核时计费**，前提没了，`.cnb.yml` 随之重启（跑在标签 `win` 的 Windows 节点上）。这条路径上走过的弯路一并留档：`76275841` 曾补回过一份缩水版 `.cnb.yml`，但它**匹配不到任何事件**（顶层缺分支键与事件键，CNB 的形态是 `分支: { 事件: [流水线] }`）——构建历史里 `push` / `pull_request` 一条都没有，比删除前更彻底地静默失效，已按 ISSUE #1229 删除。**判据没撤，换了个方向**：`tests/no-platform-ci-config.test.ts` 现在守「形态 + 登记」——顶层必须是分支键 → 事件键、必须有 `runner.namespace: group` 与非空 `tags`（漏掉会静默回落到计费的平台池）、必须挂 `pull_request` 与 `push`、且 `doc-facts` 与规范锚点句必须同步跟上；该用例在提交门槛的固定清单里，每次提交都跑。**剩下的活不在仓库里**：构建机要自己维护（Node / pnpm / git 预装，配置里第一步「工具链自证」会验），以及 13.5.4 的**按需召唤**依旧要保留（它管机器判据答不了的定性）。证据：`.cnb.yml`；规范 13.5 / 13.5.3 / 13.5.4 / 13.6.1；`tests/no-platform-ci-config.test.ts`；`changelog.d/1229-remove-dead-cnb-yml.md`（那条弯路）。
- [x] **P0-2 自动更新 —— 配置落地（签名公钥 / HTTPS 清单地址 / 签名产物与 latest.json 发布链）**。
      **承接单**：[7084](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7084)（FR-MC-04）。
      仓库侧已补齐：`tauri.conf.json` 的 `plugins.updater` 指向 GitHub 镜像 nightly Release 的 `latest.json`，
      写入 minisign 公钥并开启 `requireSignedVersion`，`bundle.createUpdaterArtifacts` 开启；
      `scripts/build/update-manifest.mjs` 从 NSIS / MSI 及其 `.sig` 生成静态清单，`package-desktop.yml`
      在有 `TAURI_SIGNING_PRIVATE_KEY` secret 时产签名安装包并 `gh release upload nightly latest.json --clobber`，
      缺 secret 时签名解析步骤直接失败（不以无签名产物覆盖 nightly 更新资产），上传 Release 前逐个校验安装包 `.sig`；空端点时
      `tauri-plugin-updater` 2.14.1 抛 `EmptyEndpoints`，客户端显示「更新通道未配置」而非「已是最新」。
      **发布管理员事项**：minisign 私钥只存 GitHub Actions secret（`TAURI_SIGNING_PRIVATE_KEY`，有密码时
      `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`），不入库、不落日志；轮换与回滚边界见
      `docs/standards/launch-and-build.md` §7.1「应用自更新」。`package-desktop.yml` 在签名发布前
      通过 `scripts/build/release-version.mjs` 基于上次 `latest.json` 自动递增 patch 并同步三处版本号，
      定期发布即可被客户端识别为更新。官方发布与自动更新仅支持 Windows：`bundle.targets` 收敛为 `nsis` + `msi`，
      `package-desktop.yml` 只跑 Windows runner，`scripts/build/update-manifest.mjs` 只收集 Windows NSIS/MSI 清单条目；
      Linux 本地构建需显式 `--bundles deb,rpm,appimage`，不属于官方发布或自动更新通道。自动回滚已由 F9/7188 补上
      （Windows：安装前备份主 exe + node sidecar + static 完整载荷并带哈希清单，回滚点准备失败默认阻断并可确认继续，
      `Builder::build` 之前计入启动失败，helper 校验恢复并写回执后才清 pending；前端经 `/api/health` 与观察期确认健康后
      清理 `updater-backup/`）。
- [ ] **P0-3 客户端崩溃上报：等外部输入 —— 一个 Sentry 项目的 DSN（代码已接线，只差 DSN 值）**。
      **承接单**：[7158](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7158)。
      **服务端与客户端都已接线**：服务端 `src/sentry.server.config.ts`（含 `beforeSend` 脱掉
      cookie / authorization；`src/sentry.edge.config.ts` 已随「无 Edge 消费者」删除）；
      客户端 `src/instrumentation-client.ts`（Next 自己加载，不经 `register()`，读
      `NEXT_PUBLIC_SENTRY_DSN`，未配 no-op，`beforeSend` 先删认证头再按 07 §7.18.2.1
      值形状守卫擦 PEM / JWT / 高熵串），`ErrorBoundary.componentDidCatch` 调
      `Sentry.captureException`（`onError` 出口保留不动，上报 `try/catch` 不承重）。
      `src/env.js` 已收 `SENTRY_DSN` 与 `NEXT_PUBLIC_SENTRY_DSN`、`.env.example` 留空位。
      **等什么**：**一个 Sentry 项目及其 DSN**（自建 / 云端都行）—— 填进
      `NEXT_PUBLIC_SENTRY_DSN` 即启用浏览器侧崩溃上报，服务端填 `SENTRY_DSN`，无需再改代码。
      **与 P0-4 一起给更省事**：source map 上传要的是**组织 slug + 项目 slug +
      带 `project:releases` 的 auth token**。
      证据：`src/sentry.server.config.ts`；`src/instrumentation-client.ts`；`src/instrumentation.ts`；`src/components/ui/error-boundary.tsx`（`componentDidCatch`）；`src/env.js`（`SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`）。
- [x] **P0-4 release / source map 关联 —— 已接线（外部输入已到位，承接单 7162）**。
      **承接单**：[7162](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7162)。
      **已落地**：组织 `readimpact` / 项目 `comfy-app-t3` 已建；带 `org:ci`（含
      `project:releases`）的上传 token 由 `sentry token create` 生成，只放本机 `.env` 或
      CI secret、不入库（硬规则 17）。`next.config.js` 外包 `withSentryConfig`（从
      `@sentry/nextjs/config` 导入，ESM 兼容），release 恒取 git sha（SDK 的
      `getGitRevision()` = `git rev-parse HEAD`，**不取 `package.json` 的 `version`**
      —— 见下方 D7）；无 `SENTRY_AUTH_TOKEN` 时整条上传链 no-op、本地构建照常，
      有 token 时上传后删 `.map`（`deleteSourcemapsAfterUpload`）；两端 `Sentry.init`
      补 `initialScope.tags.app`，release 由 `@sentry/nextjs` 自动读取构建期注入的 git sha。
      产物层另有
      `scripts/standalone-private-inputs.mjs::stripSourceMaps` 按后缀兜底删 `.map`，
      确认不随桌包出厂（§7.3）。
      证据：`next.config.js`（`withSentryConfig`）；`src/sentry.server.config.ts` /
      `src/instrumentation-client.ts`（`release` + `tags`）；`scripts/standalone-private-inputs.mjs`（`stripSourceMaps`）；`.env.example`（`SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT`）；`tests/sentry-release-sourcemaps.test.ts`。
      **未做（归 D4，不冒充已收）**：用户上下文与离线缓冲。
- [x] **P0-5 无版本化 DB 迁移** —— **已收（ISSUE #1624）**。两件事都落地了：① `drizzle/` 有了基线迁移（`0000_*.sql` + `meta/`），`pnpm db:migrate` 成为正路，与 `db:push` 产出的 schema **逐表逐列 + 索引等价**（`tests/db-migrate-equivalence.test.ts`）；② **无 TTY 下不再可能产出 0 字节库** —— 入口换成 `scripts/db/db-migrate.mjs`，它**在起 drizzle-kit 之前**做前置判决（没有 `.sql` 迁移就直接退非零），因为实测 `drizzle-kit migrate` 的原形态是**先建出库文件、再退 1**（与 P0-5 原先记的 `db:push` 那半是同一族，而 `push` 那半早由 `scripts/db/db-push.mjs` 修掉、`migrate` 这一路一直没修）。复核依据是**库里的真事实**（用户表数 + `__drizzle_migrations` 账本条数），不是退出码；用例 `tests/db-migrate-noninteractive.test.ts` 五条钉住，含两条变异（拿掉前置判决 / 把 `.sql` 筛换成「目录在不在」）。原先记的两条证据已过期：`package.json` 的 `db:migrate` 不再是裸 `drizzle-kit migrate`。
- [ ] **P0-6 无代码签名 / 公证：等外部输入 —— 两套签名凭据（缺任一个就有一侧装不上）**。
      **承接单**：[7163](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7163)。
      **不是「漏了几行配置」**：`tauri.conf.json` 的 `bundle` 段今天只有
      `active` / `targets` / `externalBin` / `resources` / `icon` / `android` ——
      **`windows` 与 `macOS` 两个键根本不存在**（不是存在但为空），因为
      **没有任何凭据可填**。
      **等什么**：
      · **Windows** —— 一张代码签名证书（`.pfx` + 密码），或 Azure Trusted
      Signing 的账号与证书 profile；
      · **macOS** —— Apple Developer Program 的 **Developer ID Application
      证书**（`.p12` + 密码），以及公证要用的 **Apple ID + app-specific
      password + Team ID**（或 App Store Connect API key）。
      **给到之后我做什么**：配 `bundle.windows.certificateThumbprint` /
      `digestAlgorithm` / `timestampUrl` 与 `bundle.macOS.signingIdentity` /
      `entitlements` / 公证环境变量，凭据全部走 secret、**绝不入库**；再补一条判据钉
      「**配了签名就不许缺时间戳服务**」—— 无时间戳的签名在证书过期后
      **连已发出的安装包一起失效**，而这个后果要几年后才显现，没有人会在现场联想到它。
      顺带把 **D7**（版本号三处手工重复、无同步守卫）一起收：签名与版本号
      是同一条发布链上的两格，分开做要动两次同一处配置。
      证据：`src-tauri/tauri.conf.json`（`bundle` 段无 `windows` / `macOS` 键）；`src-tauri/Cargo.toml`（`license` / `publisher` 皆空）。

### P1 — 安全正确性与运维可见性

> **A 系列逐条复算（2026-09-30）**：本批给闸门类端点补用例时，把 A1–A10 每一条都
> 对着当前代码重读了一遍。结论是**这个表在 2026-09-27 就写错了**：`8740948 fix(security): batch1 hardening`
> 一次改了 8 个源文件（A2 / A3 / A6 / A7 / A10 的修复全在里面），而**同一次提交**把这 5 条
> 登记成「待办」—— 修了的东西留在待办栏里，表现是「证据行号还在、内容早就不是那样」
> （A2 当时写的 `task.ts:179-194` 如今指的是别的过程）。
>
> 这不是文档瑕疵，它比没修更危险：待办栏里有一条「IDOR 未修」，后来人就会按它去设计
> 防线、或在评审时据此认为这块没有判据。所以本轮的口径是 **勾销必须与判据同批** ——
> 一条安全项被关闭时，必须能指出「哪条用例在钉它」（下面每条 `[x]` 都写了判据文件名）。
> 复算没找到能机器判的形式（「这条已经修了但没勾」是语义判断，写个启发式扫描器
> 只会误报一片、本身就成了会静默失效的清单 —— 见 §12.18 末段），因此只落这一条口径。
>
> **第二批（同月）接着复算了 A4 / A5**：A4 同样属于「早修了、没勾、判据是弱断言」，
> 已勾销并把判据加强；A5 的口径本身是对的，但**漏了第四个落点**（`setting.openExternal`），
> 而且四份实现里三份是前缀正则、实测两个方向都错 —— 已收成 `src/lib/url-scheme.ts` 一处。
> 顺带照出 A4 那次脱敏的**副作用**，另立 **A11**（远端模型密钥被「保存一次设置」清掉，
> 同日已修）。这条是本轮唯一「修一个洞的同时挖出一个洞」的记录，值得留着：
> **脱敏与回写必须一起设计** —— 出口把某个字段抹掉时，「这条没值」与「这次不覆盖」
> 就从两态变成三态，而覆盖式写入（`replaceAll` 这类）读不出第三种意图就会变成数据丢失。
>
> **⑨ 第一刀（同日）把这同一族判据推到素材库**：A12（scope 不判归属）当场修掉并配 36 条
> 判据；顺带把同一条链上更靠外的那一环记成 **A13** —— `/api/generated` 只判路径包含、
> 不判会话与归属，A12 把列表收紧之后「直接猜路径读」仍然敞开。留着它是为了不让
> 「素材库测过了」被读成「产物读取也安全了」。**下一刀就按这个名字把它修掉了**（见 A13 条目）。
>
> **⑨ 第二刀（同日）把「router 没有执行者」变成了一件已经发生的事**：给 `film` / `train` /
> `model` / `llm` 补 52 条判据时，照出的不是弱断言，而是**一个从 Prisma→Drizzle 迁移那天起
> 就没跑通过的 procedure** —— `train.cancel` 每次都 500，根因是仓储那个
> `select?: unknown` + `db.select(select as never)` 把调用点的形状错误整个咽掉（见 F13）。
> 「闸门坏了没人红」是这一族一直以来的说法；这一刀给它补了一个不是闸门的实例：
> **没有执行者的地方，烂掉的不只是判据，还有功能本身**。

- [ ] **A1 无会话回落演示用户（`loginRequired` 死字段已退役）** —— [承接单 7164](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7164)：
      登录页与登录开关已移除，无会话一律回落演示用户（`src/lib/auth-server.ts` 的 `requireServerUser`、
      `src/server/auth/request-user.ts`；`authedProcedure` 在 `src/server/api/routers/*.ts` 出现 234 次）——
      「本机单用户不做登录墙」这条**取舍已定**。字段侧已收：`AppSettings.loginRequired` 与
      `DEFAULTS.loginRequired` 都已删除（读盘只保留 `DEFAULTS` 认识的键，老设置文件里残留的那一键
      会在下一次保存时自然剥掉）。**仍未收的是这条取舍本身**：约 20 个 router 在多用户部署下
      对匿名请求可写，需评估默认强鉴权或把「本机单用户」显式化。
      ⚠️ 它同时是 A2/A3/A6/A7/A8 那一批「越权」的实际可达性前提：单用户本机部署下这些
      洞打不到别人，但**多用户开了登录就是真洞**，所以判据一律按「越不过去」写，不按
      「当前部署形不形得成」写。
- [x] **A2 IDOR：`task.workflow` 无归属校验（已修 + 本批补判据）**：`8740948 fix(security): batch1 hardening`
      已把快照读取挡在归属判定之后（他人 id 与不存在的 id 走同一句 `NOT_FOUND`，不给探测用），
      但**台账没勾、也没有任何用例判它** —— 判据现在在 `src/server/api/routers/task.test.ts`
      「他人任务 → NOT_FOUND」，且 `task.ts` 首次进覆盖率门槛。
      证据：`src/server/api/routers/task.ts`（`workflow` 段）、`src/server/api/routers/task.test.ts`。
- [x] **A3 IDOR：`project.outputs` 无归属校验（已修）+ 同族 `project.upsert` 越权写（本批新照出并修复）**：
      `8740948` 给 `get` / `patch` / `outputs` 三个读出口加了 owner 判定，同样没勾、没判据。
      本批写 `project.router` 的第一批用例时照出**同一族里漏掉的那一个**：`upsert` 的 id 由
      客户端生成（画布 localStorage 的 `proj_*`，每次自动保存原样送上来），而
      `projectRepository.upsertForUser` 的 update 分支**只按 id 定位行** —— 任何人把一个别人的
      项目 id 写进请求，就能把对方的 `name/nodes/edges` 整幅覆盖掉。现在 `upsert` 与 `get`/`patch`
      同口径先判归属，他人 id → `FORBIDDEN` 且**一行都不改**，并在服务端留一行 warn
      （这一路的客户端是「尽力而为的镜像」，失败被前端吞掉，warn 是唯一痕迹）。
      判据：`src/server/api/routers/project.test.ts`（17 条，含越权写 / 越权读 / 跨用户删三态）。
      证据：`src/server/api/routers/project.ts`、`src/lib/core/repository-project.ts`（update 分支
      仍只按 id —— 归属判定在 router 层，与 `get`/`patch` 同一处口径）。
      **同族第二段（客户端那一半）已补**：那句「warn 是唯一痕迹」原本是缺陷的自白 ——
      归属闸装上之后，`FORBIDDEN` 成了一格**新真实存在**的失败，而
      `canvas-store.persistProjectToServer` 的 `catch {}` 把它和「dev server 正在重启」
      压成同一种静默：界面显示已保存、换端口 / 换设备一看画布是空的，用户毫无线索，
      而再试一万次也不会成功。现在按「重试有没有用」分两档
      （`src/lib/project-canvas/sync-notice`：确定被拒 → 可查的登记表 + 广播 →
      `use-project-persistence` 弹一条带画布名字的提示；暂时拿不到 → 只留一行日志），
      提示正文**按码翻成人话**（`BAD_REQUEST` 的服务端 message 是 zod 的 JSON 形状，
      直接进 toast 等于把内部结构甩给用户 —— 「有出口」的那一半是读得懂；
      原文与 `code=` 另走一行日志，界面上看不见码就得能查回来），
      删除侧同一条判据（原先是 `.catch(() => undefined)` —— 「本机已经删了、
      服务端没删掉」的后果是换端口时它再冒出来，说的是那一句而不是笼统的「同步失败」）。
      ⚠️ 这一族的日志在浏览器侧只能走 `console`（pino 是服务端通道，打进浏览器包
      既跑不起来也会点着 `client-bundle-node-builtins` 那条判据），而
      「日志唯一通道」默认禁止 `src/lib` 直写 console —— 正解是按
      `tests/single-logger-channel.test.ts` 自己的机制把**这一个文件**登记进
      `CLIENT_ONLY`（首行 `"use client"` + 那三条判据逐条答得出），
      不是放宽判据、更不是整目录免检。
      判据：`sync-notice.test.ts` 26 条（分类两档各 6+8 态、去重、成功撤销，
      「zod 原文不进界面」与「日志里查得回码」各一条）+
      `canvas-store.test.ts` 新增 5 条（含「本地索引照常写入」这句不许回归的语义）+
      `use-project-persistence.test.ts` 3 条（**挂载时先读表**那一格单独立一条：
      写镜像的入口不止画布那一页 —— 工作区首页新建、画廊删除都会发镜像，而那些页面
      没有提示器，广播发出去没人接且不排队重放，所以只订阅必然漏）。
      证据：`src/lib/project-canvas/{sync-notice,canvas-store}.ts`、
      `src/components/studio/project-canvas/hooks/use-project-persistence.ts`。
- [x] **A4 LLM `apiKey` 明文回传客户端（已修 + 本批把判据加强到「整个出口序列化后一个字都不带」）**：
      `8740948` 就把 `configGet` / `configSave` 的出口改成脱敏形状了（顶层 `apiKey` 剥掉、
      改发 `hasApiKey`，远端条目逐条 `apiKey: undefined`），台账同样没勾。
      原有判据（`src/lib/llm/server.test.ts`）只断「那两个键是 undefined」—— 而这一族故障的表现是
      「密钥跟着配置接口一起发到浏览器、再跟着日志一起落盘」，所以本批把它换成**整个出口对象
      序列化后两把密钥（顶层与远端条目各一把）一个字都不出现**，并显式种进库里（不再是 null）。
      ⚠️ 那次脱敏带来一条新的副作用（**A11**，同日已修）：脱敏后的清单被覆盖式回写，
      「没带密钥」与「清空密钥」在旧形状里是同一个 `null`。
      证据：`src/lib/llm/server.ts`（`getConfigForClient`）、`src/lib/llm/server.test.ts`。
- [x] **A5 SSRF / 协议白名单（已修复；本批复算出「同一个口径漏了第四个落点」并补上）**：
      `llm.configSave` 的 `baseUrl` 与 `setting.comfyEmbeddable` 的 `base`/`hostOrigin` 输入层加
      `^https?://` 校验（与已删的 `trainerUrl` 同口径），挡 `file://` 等非 http 协议；
      `comfy-embed.ts` 的 `probeComfyEmbeddable` 已有 `isHttpOrigin` 运行时防护。
      **复算照出两件事**：
      ① 同一句话在库里写了四遍（一份 `new URL()` 解析 + 三份前缀正则），而前缀正则实测**两个方向都错**
      —— 误拒合法的 `HTTPS://x`（大小写敏感）、误放行 `http://␣␣` 与 `http://x y`（不是合法 URL，
      存进设置后每次连它都换回一句难查的连接错误）；
      ② 覆盖面漏了**危害最大的那条**：`setting.openExternal` 的目标地址由请求方给，而它只过
      `z.string().url()` —— 那道闸管「是不是一个 URL」，`file:` / `javascript:` / 自定义协议
      （Windows 的 `search-ms:`、`ms-msdt:`，本应用的 `comfyapp:`）全都算「是」，
      而 `cmd /c start "" <协议>:…` 会**直接拉起协议处理器对应的本机程序**。
      修法：判据收成 `src/lib/url-scheme.ts` 的 `isHttpUrl()`（按 `new URL()` 解析、一处定义），
      四条出口全部改吃它，并在 `openUrlInBrowser()` 里**发起 IO 之前**拦 —— 内部那两条
      （`comfyOpen` / `dbStudioOpen`）给的本来就是 http 地址，加闸不改行为。
      判据：`src/lib/url-scheme.test.ts`（12 条）、`src/lib/shell/open-in-browser.test.ts`（12 条，
      含「拒绝时一次都不 spawn」与「URL 必须是独立 argv 元素」）、
      `src/server/api/routers/setting.test.ts`（34 条，端到端不 mock 地基）。
      证据：`src/lib/url-scheme.ts`、`src/lib/shell/open-in-browser.ts`、
      `src/server/api/routers/setting.ts`、`src/server/api/routers/llm.ts`。
- [x] **A6 `/api/custom-nodes` 参数注入 → 任意文件覆写（已修 + 本批补 35 条判据）**：
      `8740948` 加了 `safeSpawnArg()`（拒 flag 形态 / 空 / 超长 / shell 元字符），此前无执行者。
      判据现在分两层：坏形状必须在 **spawn 之前**就被拒（`expect(spawn).not.toHaveBeenCalled()`
      —— 只在响应码上打勾等于没拦住），合法包名则钉住 argv 的形状（`--only-pkgs` 永远是
      **一个**值、`--out` / `--report-out` 的位置与内容不许被客户端挪动）。
      顺带修掉同一条路径上的浪费：`parents` 为空批时 `runDiscover([])` 照样按
      python3 → python → py 轮三遍（各带一次超时与一次进程启动），现在空批直接回空结果。
      证据：`src/app/api/custom-nodes/route.ts`、`src/app/api/custom-nodes/route.test.ts`；
      GET 侧（manifest / report 读取 + 摘要缓存指纹）的执行者随 E7 那一批补上，同批照出
      「数组也被当成清单体」那一处判据用错守卫。
- [x] **A7 `workflow.create.sourcePath` 读本机任意文件 + 路径回显（已修 + 判据已在）**：
      `8740948` 加了 `isWithinAllowedLocalWorkflowRoot()` —— 只允许配置目录
      （`LOCAL_WORKFLOWS_PATH` / ComfyUI `workflows`）下的文件，闸在 `importFromLocalPath`
      **之前**（用例断言它没被调用）。判据：`src/server/api/routers/workflow.test.ts`
      「根目录之外的路径在导入闸上被拦下，且不碰磁盘导入」。
      证据：`src/server/api/routers/workflow.ts`（`create` 段）、`src/lib/comfyui/local-workflows.ts`。
- [x] **A8 `task.delete` 缺路径包含校验（已修，并查出两处真缺陷）**：
      这条与 `openFolder` 白名单「不自洽」的根因是**同一个布局被三处各拼一遍**，而三处已经分叉：1. `task.delete` 只拼 `public/generated/<taskId>`，可 `executor-finalize` 对**项目任务**落的是
      `projects/<projectId>/<taskId>` —— 在画布里删任务永远删不到产物目录，磁盘单调增长；2. 同函数里逐张 `unlink` 时把 `TaskImage.localPath`（`/api/generated/...`）解析成
      `public/api/generated/...`（多了一段 `api`）→ 每次 ENOENT，一张图都没删掉过；3. 两条失败都被 `.catch(() => undefined)` 吞掉 —— 既没有日志、也没有任何数字会动。
      落盘侧还反向缺判据：`projectId` 由客户端生成，一个 `../../x` 形状过去能把产物写到
      产物根之外（而 `/api/generated` 的白名单只认根内，写出去等于文件永远读不到）。
      修法是让布局只有一处定义：`src/lib/media/output-paths.ts`（`taskOutputDir` 同时算目录
      与判越界，`taskOutputUrl` 与它同源），落盘 / 打开 / 删除三个调用点全部改吃它；
      逐张 unlink 那条删掉（每张产物都在目录内，整体删除才是这一层该做的，
      逐张删反而可能碰目录外的文件）。越界处置留在调用点：打开 → `FORBIDDEN`、
      删除 → 只删库行并 warn、落盘 → 硬失败由 `complete()` 收口成任务失败。
      判据：`src/lib/media/output-paths.test.ts`（16 条，含「解析结果就是根本身」→ null）+
      `task.test.ts` 的三条 delete 用例（项目目录按 `projects/<pid>/<tid>` 删 / 越界不动磁盘 /
      rm 失败不阻塞删库但原因可见）。证据：`src/lib/media/output-paths.ts`、
      `src/server/api/routers/task.ts`、`src/lib/comfyui/executor-finalize.ts`。
      **A8 第二段（本批）：同一条错在另一处活了下来 —— 「合成成片」每条镜头必败。**
      复算「谁在自己拼这份布局」得到的不是当年那三处，而是**七处**：`materials.ts`
      （还自带第二份包含判据）、`workshop/media-source.server.ts`（模块级常量 + 第二份地址
      解析，而那份越界判据少了 `path.sep` 边界 —— 同级 `generatedX` 会被算作根内）、
      `film/compose-film.ts` 四处 join 外加自己写一遍 `/api/generated/films/…`、
      `film/compose-steps.ts` 的 `clipPathOf`、`api/film/bgm/route.ts`、
      `comfyui/firstframe.ts`，第七份**在全部 TS 检索面之外**：
      `scripts/devtools/comfyapp-open-folder.ps1` 把 `comfyapp://open` 的允许根写死成
      `..\public\generated`。其中两处的结论**互相相反** —— `firstframe.ts` 剥了 `api/` 段
      （所以首帧一直是好的），`clipPathOf` 只剥前导斜杠，于是库里 `filmShot.videoPath`
      （= `TaskImage.localPath` = `taskOutputUrl()` 写的 `/api/generated/…`）被解析成
      `<cwd>/public/api/generated/…`：那个目录不存在，ffmpeg 报找不到输入，去字幕重试仍失败，
      最后 `markFailed` 收口成一句「镜头 N 归一化失败」。
      ⚠️ **而这条曾经被断言反过来背书**：`compose-steps.test.ts` 旧的一条写
      `expect(...).toBe("/proj/public/api/generated/films/x.mp4")` —— 用例在替 bug 签名。
      这是 A8 那句「修了一处不等于修完」的第二次实证，也是为什么这一段的判据要扫**全部** src。
      修法：`output-paths.ts` 补「地址 → 磁盘」的唯一解析（`artifactDiskPath`：两种形状同答案、
      坏百分号编码判成「不是产物地址」而不是抛 `URIError`、越界返回 `null` 让调用点处置 ——
      口径同 `taskOutputDir`），七处全改吃它 + `generatedRoot()`；子层与地址前缀也收到同一处
      （`materialsRoot` / `filmsRoot` / `filmBgmRoot` / `ARTIFACT_URL_PREFIX` / `artifactUrl`）。
      **前缀那句断言是对外承诺**：磁盘根将来搬到哪，`/api/generated` 都不能变 ——
      它写在库里那些 `localPath` 里，改了等于历史产物全部读不到（这也是 A13 残留那条
      「搬出 public/」可行的前提）。
      判据：`tests/artifact-layout-single-source.test.ts`（固定清单 14 → 15）四条 ——
      src 里零第二处（五种被禁形状，先剥注释再扫）、扫描面非空且唯一出处确实在面里、
      五种形状各有一个实例真能被照出来（照不出就是装饰，不是判据）、**跨语言成对**：
      ps1 的允许根按 `$PSScriptRoot` 实解析一次必须等于 `generatedRoot()`
      （比绝对路径而不是比「去掉 `..` 之后的段数」—— 写成 `..\..\public\generated` 段数一样）。
      反向验证：往任一模块塞回 `path.join(process.cwd(), "public", "generated")` → 判据点名
      那份文件；把 ps1 改成 `..\..\` → 只有成对那条红。
      已知边界（写在判据头部，不冒充「全收」）：三处**给人看的 UI 文案**
      （`ProjectOutputs.tsx` / `ProjectOutputsMetadataSheet.tsx` / `MaterialLibraryPanel.tsx`
      里的 `public/generated/…`）不是路径构造、不在扫描面内 —— 视图层引不到这份纯 Node
      地基（`node:path` 会被客户端打包判据拦），所以它们只能跟着「搬根」那天一起改，
      已挂进 A13 残留那条。
- [x] **A9 限流覆盖面不全（已收：REST 写路由 26/26 挂闸 + tRPC 写过程全量档 + 防复发硬闸）** —— [承接单 7165](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7165)：`middleware.ts` 那半已不成立（Next 16 约定名换成
      `src/proxy.ts`，只管 `/generated/**` 的 rewrite 兼容）；`trustedOrigins` 那半已收在
      `src/server/better-auth/origin-policy.ts`（判据 `tests/better-auth-origin-policy.test.ts`）。
      本批收口：① tRPC 在 `authedProcedure` 的 mutation 分支上统一挂一档宽预算（10s / 120 次，
      键 `mutation:<userId>`），敏感操作另有更严的 `rateLimitedProcedure`（10s / 20 次），两档
      各自成键互不掩盖；② REST 侧 26 条带写方法的路由全部挂 `~/server/lib/rest-rate-limit`
      （原先只有 6 条），预算按「这个端点有多贵 / 前端会不会连发」逐路由写死并在注释里说明；
      ③ 防复发：`scripts/gates/check-write-rate-limit.cjs` 硬闸（漏挂红、豁免留着不撤也红），
      豁免走 `scripts/gates/.write-rate-limit-exempt.json`（今天 0 条）。

- [x] **A10 脚手架残留 `post.getSecretMessage` 不在路由表（已移除，本批复算勾销）**：
      `8740948` 一并删掉了它。（写这条时 `src/server/api/routers/post.ts` 还剩
      `getLatest` / `create` 两条、都在 `authedProcedure` 后；那整个脚手架口后来随 E3
      「零执行者的死口」那一批删净 —— 见 `src/server/api/root.ts` 文件头，现在这个文件
      已不在树上。）（台账当时把「修了什么」写进了代码注释，
      却没改这张表 —— 见上方 P1 段首的复算说明。）
- [x] **A11 远端模型密钥被「保存一次设置」清掉（A4 那次脱敏的副作用，本批照出并修复）**：
      `getConfigForClient` 下发的远端条目**不带 `apiKey`**（A4 要求的脱敏），而
      `llm.configSave` 走 `remoteModelRepository.replaceAll(...)` —— 那一条批量语句是
      「整份覆盖」：入参里没有 `apiKey` 就写 `null`，`onConflictDoUpdate` 也照传值覆盖。
      于是设置页把**刚拿到的那份清单**原样回写一次，每条远端模型的密钥就被写成 `null`。
      用户表现：填过一次密钥的远端模型，隔一次设置保存就 401，而界面没有任何地方说过「密钥没了」。
      同一条语句里 `workshopAdapters` 是**从既有行继承**的，`apiKey` 却没有 ——
      一个函数内两种语义，正是「覆盖 vs 合并」没收口的形态。客户端那条路也给不出信号：
      `updateRemoteModel` 在「用户没重填」时写 `(existing?.apiKey ?? null)`，
      与「显式清空」（`clearApiKey`）到服务端**长成同一个样子**，所以必须两端一起改。
      **修法（三态，一次改到四个位置）**：
      · `~/lib/llm/types.ts` 新增 `normalizeEntryApiKey()` —— 非空串 = 写新值 /
      `null` 或空白串 = 显式清空 / 缺键与 `undefined` = **不提供意见**；
      `normalizeExtraModels` 与 `splitExtraModels` 都改吃它（这两处此前各写一份
      「不是非空串就折成 null」，正是把三态压成两态的地方）；
      · `replaceAll` 缺键时从既有行继承（与 `workshopAdapters` 同一处理，且不二次加密 ——
      继承的是库里那份密文原样）；
      · `getConfigForClient` 逐条下发 `hasApiKey`（密钥照旧不出门，但「这条配过」出门，
      客户端才有办法表达「我没重填」）；
      · `updateRemoteModel` 未重填也未清除时**省略该键**（草稿不揣测保留值）。
      顺带修掉同一条写入路径上的另一半问题：`replaceAll` 此前把远端密钥**明文落库**
      （`llmConfig` 那条路径一直是 AES-GCM 加密的），而 `db.sqlite` 会被 `next build`
      整份复制进 standalone 产物 —— 正是硬规则 17 说的那条「密钥明文分发」通道。
      读取侧 `decryptLlmKey` 对历史明文值原样透传，老数据不受影响。
      判据：`src/lib/llm/types.test.ts`（三态 + 两个归一器同源）、
      `src/lib/core/repository.test.ts`（「全量同步」那条现在验「缺键=继承、密文原样搬运、
      明文不落盘」，另有一条专测三态）、`src/lib/llm/server.test.ts`（出口带 `hasApiKey`
      且整个序列化结果一个字密钥都不出现）、
      `src/app/(main)/settings/hooks/use-settings-page.test.ts`（客户端三态表达）。
      证据：`src/lib/llm/types.ts`、`src/lib/core/repository-user.ts`、
      `src/lib/llm/server.ts`、`src/app/(main)/settings/hooks/use-settings-page.ts`。
- [x] **A12 素材库的 scope 不判归属：能把别人的项目 id 填进参数读写删（本批修复 + 判据）**：
      素材库是文件系统支撑的，分片方式就是**把画布项目 id 直接当目录名**
      （`public/generated/materials/<projectId>/<folder>/<file>`），所以「scope」这个参数
      同时是路径片段与权限边界。旧代码只判了前者（`sanitizeScope` / `sanitizeFileName` /
      `folderDir` 的包含断言），没判后者，于是两条越权路都通着：
      ① `scope=cross` 直接返回 `listScopes()` —— 等于把「本机都有哪些项目」当成一份
      可枚举清单交出去，再顺着它翻每个项目的素材；② 把别人的 `proj_*` 填进任意参数，
      读得到别人的文件、写进别人的面板、删得掉别人的文件。
      两个入口（tRPC `material.*` 与 REST `/api/materials`）**各写一份** `resolveScopes`，
      两份都漏了同一条判据 —— 正是 §12.12 说的形态。
      修法：判据收成 `~/lib/media/materials.ts` 一处（`materialScopeOwnership` /
      `visibleMaterialScopes` / `canWriteMaterialScope`），两个入口都吃它。三态而不是两态：
      `mine` / `foreign`（一律看不见、不可写）/ `unclaimed`（共享区，或库里还没这一行 ——
      画布 id 由客户端生成、镜像是尽力而为，把「还没同步上来的新项目」判成不可写会
      直接堵死上传素材这条路）。处置口径照搬 A2 / A3：**越权与不存在同形**
      （REST 404、tRPC `NOT_FOUND`），且写 / 删的拒绝发生在 `writeFile` / `rm` / `unlink` 之前。
      判据：`src/app/api/materials/route.test.ts` 18 条（含「一次都没落盘」的断言）；
      反向验证两处：写闸短路 → 恰好 4 条红，读侧收窄摘掉 → 恰好 3 条红。
      证据：`src/lib/media/materials.ts`、`src/app/api/materials/route.ts`。
      （这条当初登记时是**两个门各 18 条**：tRPC 的 `material.*` 也有一套。那一扇门后来
      因零消费方删掉了 —— 判据不减、面收成一条，见 E3′。）
- [x] **A13 产物与素材的读取口是纯路径静态流：`/api/generated/[...path]` 没有会话校验、也没有归属（本批修复 + 判据）**：
      这个端点原先只做「解析后仍在 `public/generated` 之内」那一条路径判据（那条有判据，
      #1260 补的），于是任何能访问该端口的一方都能按路径读走**所有人**的任务产物与素材
      —— 落点命名里就写着主人的身份：`projects/<项目 id>/<任务 id>`、`materials/<项目 id>/…`、
      `<任务 id>/…`、`films/<成片 id>.mp4`。A12 把「列表」收紧之后，这一环是同一族的
      最后一公里：列表看不见 ≠ 猜不到路径就读不到。
      修法分三层，各判各的：
      ① **会话** —— 入口改吃 REST 面唯一闸门 `requireRequestUser()`，无会话 401；
      ② **归属** —— 新增 `src/lib/media/output-access.ts` 作唯一判据，回答的是
      「这条产物**能否被确定属于别人**」（三态里保守的那一半）：项目两族直接吃 A12 那份
      `materialScopeOwnership`（**不再写第二份**「目录名是谁的」），`films` 查出成片行，
      其余按 `<任务 id>` 查任务行。库里查不到一律不算别人的 —— 判成别人的会把用户自己的
      历史产物打成 404 且毫无线索，判成自己的最多是被读到，代价不对称。
      拒绝发生在 `fs.readFile` **之前**，状态给 **404 而不是 403**（与「文件不存在」同形，
      这个端点不顺带回答「某个 id 存不存在」；口径同 A2 / A3 / A12）。
      ③ **接线**（这一层是写到一半才发现缺的，也是本条最值钱的部份）—— 上面两件做完
      自评已经是「修好了」，实测却当场推翻：产物根是 `public/generated/`，而 `public/**`
      由 Next **按静态文件直接发出、不经过任何 route handler**。同一个文件、两个 URL：
      `/generated/<taskId>/img_0.png` → 200 带出 1154930 字节原图（`Cache-Control: public, max-age=0`），
      `/api/generated/<taskId>/img_0.png` → 401。把 URL 里的 `api/` 去掉就整条绕过，
      而且桌包（standalone 起的服务）与 dev 两处一致。修法落在 `src/proxy.ts`
      （Next 16 的 `middleware` 继任者，本仓库原本是一份空转的落点）：把 `/generated/**`
      rewrite 进 `/api/generated/**`，让两种形状过同一道闸 —— 旧数据里 `/generated/...`
      形状的 URL（`workshop/media-source.server.ts` 历史上两种都收）因此继续可用，
      只是也得过闸。**配置层做不到这件事**：`next.config.js` 的 `rewrites()` 返回扁平数组
      时属于 `afterFiles`，实测压不过 `public/` 里的真文件（另起一份最小 Next 应用验过）。
      这一层自己还藏着一档更静默的：沿用下来的那条 `matcher` 通配把**带点的路径整个排除**
      （为了不动静态资源），而产物 URL 个个带扩展名 —— 只删 `matcher` 里产物前缀那两条、
      `proxy()` 一行代码不动，`/generated/<taskId>/img_0.png` 立刻回到 200、`/api/…` 仍 401，
      且**零报错**。「规则写了」与「规则跑到了」是两件事。
      折完之后在**桌包 standalone 形态**上按四档实测（`loginRequired` 打开、会话来自临时隔离库，
      两种 URL 形状逐档同答案）：无会话 → 401；有会话但那一行任务属于别人 → **404**；
      属于自己 → 200；库里查不到这一行 → 200（保守侧）。第四档就是「历史产物不误伤」这句
      话在真机上的形状，前三档是「挡得住」在真机上的形状。
      另注：已删除的 `src/middleware.ts` 与 `src/proxy.ts` **不能并存** —— 实测 Next 16.3.5 在
      `next dev` 期抛 `Both middleware file and proxy file are detected` 的
      unhandledRejection，新加的那条一个字都不生效。加规则一律改 `src/proxy.ts`。
      两处刻意留下的边界，写在这里而不是被 `return false` 吸收：
      · **只在 `loginRequired` 打开时启用归属判定** —— 关掉时每个请求都解析成同一个演示
      用户，判定在数学上不可能有不同结果，只会因历史行的 `userId` 漂移把用户自己的产物打裂；
      · **`films/bgm` 是无主内容**（上传口 `api/film/bgm/route.ts` 落在全局单一目录、
      不记归属），判不了就明写在 `UNSCOPED_PREFIXES` 里 —— 新增落点时先问「它属于某个用户吗」，
      属于却没进这张表的，就是漏了一条判据。
      顺带一处**只有加了归属之后才成立的**收紧：`Cache-Control` 从 `public` 改 `private`
      （长缓存与 `immutable` 保留）。产物按任务目录一次性写入所以敢长缓存，但标 `public`
      等于允许共享缓存把 A 的产物回给 B —— 那会让上面那道闸只剩形式。
      判据：`src/lib/media/output-access.test.ts` 19 条（内存 SQLite + 真 Drizzle，
      逐族钉「我的 / 别人的 / 查不到」三档，并断言无主前缀**根本不去查库**）+
      `src/app/api/generated/[...path]/route.test.ts` 11 条（401、403 两种形状、
      他人产物 404 且一次都不读盘、单用户跳过判定、`private` + `immutable`）+
      `src/proxy.test.ts` 9 条（改写只动 pathname、查询串保留、`/api/generated` 不二次改写、
      以及直接断言 `config.matcher` 里有产物前缀那两条）。
      反向验证八处，每处只红该管的那几条：归属闸整块摘掉 → 2 红；不分单/多用户无条件判定 → 1 红；
      缓存退回 `public` → 1 红；无主前缀豁免摘掉 → 2 红；「查不到」改判成别人的 → 1 红；
      `projects` 一族漏判（落到任务查询）→ 1 红；`matcher` 漏掉产物前缀 → 真机 200/401 分叉
      （单测里断言 `config.matcher` 那两条即在位）；只留静态口不设 rewrite → 同一份图两处答案不同。
      代价与残留：每次读取多一次按主键的行查询（产物一文件一次，浏览器侧另有 `private`
      长缓存，本机 SQLite 上不构成瓶颈）；产物请求现在多过一层 proxy（dev 实测该层 ~0.3s
      含首次编译，稳态为亚毫秒级 rewrite）；**逐条按路径前缀判归属仍是「命名即权限」这一族
      的根本形状** —— 盘上文件本身没有属主记录，哪天落点命名换了形状，这张判据表就得同步，
      所以布局与判据两份都在 `src/lib/media/`（`output-paths` 管形状、`output-access` 管属主）
      并要求新增落点同批改。**另一条残留同源于此，本批关掉了**：产物以前住在 `public/` 下，
      而 `public/**` 由 Next 按静态文件直接发出、不经过任何 handler —— 那条旁路只能靠
      `src/proxy.ts` 的 `matcher` 记得写全来堵，漏一个形状就是「一行代码不动、判据零执行、
      零报错」。现在根搬到仓库根的 `generated/`（`generatedRoot()` 一个表达式），
      静态通道**不再存在**，判据只剩 route 一处。这一刀能做起来，靠的是上一刀
      （A8 第二段）把七份副本收成唯一出处 —— 于是「搬」真的只是一处改：
      · **URL 一个字都没动**：`/api/generated/…` 是写进库里的值，也是 `ARTIFACT_URL_PREFIX`
      这条对外承诺；搬的是磁盘位置，历史行照常读得到（判据在 `output-paths.test.ts`）。
      · **`src/proxy.ts` 那条 rewrite 留着，但职责降级**：它从「安全上的必须」变成
      「让老数据里 `/generated/…` 那种形状仍然走闸」的兼容层。漏配 `matcher` 的表现
      也随之从「绕过闸门拿到原图」变成「这条路 404」—— fail 的方向从泄漏变成读不到。
      这个取舍写进 `proxy.test.ts` 与 `proxy.ts` 的注释，别按旧理由理解这一层。
      · **历史盘上文件一次性搬**（`artifact-root-migration.server.ts`，接在
      `src/instrumentation.ts` 的 nodejs 分支、排在会读镜头视频的成片恢复之前）：
      三条硬约束各有用例 —— 新根已有同名条目时**留在原地绝不覆盖**（这条优先于
      「搬干净」）、Windows 上被占用（EPERM）时**不抛**但写一条说清「哪个条目、留在哪」的
      面板错误（硬规则 4）、第二次调用是空转（幂等靠「旧根还在不在」，不靠额外状态）。
      反向验证：把「同名就跳过」短路掉 → 恰好那条「绝不覆盖」的用例红。
      · **三处 UI 文案不再自己抄路径**：组件里那句 `public/generated/projects/…` 之前是
      布局的第二份字面量，而抄的那一份不会随搬迁而红，表现就是「界面让人去翻一个
      已经不存在的目录」。现在形状在浏览器安全的 `output-layout.ts`（不引 `node:path`，
      所以视图层能引；`output-paths.ts` 反过来 import 它并原样再导出，避免「有两个地方
      可以抄」），界面用 `artifactDirDisplay()` / `ARTIFACT_ROOT_DIR`。
      · **顺手关掉一条分发卫生账**：`build-desktop.mjs` 无 filter 整树拷 `public/**`，
      而 `standalone-private-inputs.mjs` / `check-standalone-contents.cjs` 两道清单
      放行 `public` 的理由写的正是「静态资源与**生成图落地目录**」—— 也就是构建机上
      攒的产物会跟着桌包分发（硬规则 17 禁的是「开发机私有输入」，本机图片算不算
      私有输入不替用户定性，形状先记下）。新根 `generated` **不在任何一层顶层白名单里**，
      默认拒绝直接把它挡在包外，无需新增条目；两处注释同步改成「产物不在这里」。
      **已知窗口（不当缺陷修，但要说清）**：`src/instrumentation.ts` 在 dev 下懒编译
      （实测 `✓ Ready` 之后约 40s 才跑这一支），所以升级到本版的开发机，头 40 秒里读
      历史产物会拿到 404；桌包（standalone）是进程起来就跑，用户侧没有这个窗口。
      要关掉得在 `scripts/dev-launcher.mjs` 的预检里加一步 —— 那是「全平台唯一编排」，
      动它前须完整读 launch-and-build §1–§3，本批没为这 40 秒去碰启动链路。
      **一处欠同步的注释（改名不改行为，但留给下一次碰壳的那批一起做）**：
      `src-tauri/src/lib.rs:1051` 那段「运行期目录都按 `process.cwd()` 解析」的清单里
      还写着 `public/generated/`，应为 `generated/`。不在本批改的理由是实的：
      暂存里出现 `src-tauri/src/*.rs` 就会付 `cargo test`（本机冷 430s）并触发
      「改了壳必须重编 release」那道时效判据（`scripts/gates/shell-gate.mjs`），
      为一条注释让整个 PR 背上一次完整壳编译不值 —— 但**这条不是「以后再说」**：
      下一次任何动到壳的 PR，把这一行捎上一起改。
      ~~搬家之外还欠一件：静态口原本支持 `Range`，折进 route 之后 `Range` 被忽略~~
      **（已关，本批）**：形状判据收成 `src/server/lib/range-request.ts` 一处（RFC 7233 的单档，
      三种结论：整份 / 一段 / 满足不了），route 只把它翻成状态码 —— 一处补、两种 URL
      形状（`/api/generated/…` 与兼容层的 `/generated/…`）都吃到。读法也一起换了：
      原来是 `fs.readFile` 整份读进内存再切，现在按窗口 `fs.open` + `read(buf, 0, len, start)`
      只读那一段（否则「拖一下进度条」= 整份成片进内存，这条支持就白做）。
      实测（`next dev` 起服务，打一份 1 154 930 字节的真产物）：无 `Range` → 200 全量；
      `bytes=0-99` → **206** + `Content-Range: bytes 0-99/1154930` 且 body 恰好 100 字节；
      `bytes=200-` → body 1 154 730；`bytes=-50` → `bytes 1154880-1154929/1154930`；
      `bytes=99999999-` → **416** + `Content-Range: bytes */1154930`；
      `bytes=0-1,2-3` 与 `bytes=500-100` → 200（按 RFC 这两条是语法无效，**不许判成 416**）。
      顺带两条只有跑起来才看得见的口径：`Accept-Ranges: bytes` 必须在场（缺了它，
      浏览器第一次 seek 才会想起发 `Range`）；短读（同名产物被重新生成、文件在请求内变短）
      要把 `Content-Range` 一起收窄 —— 承诺 6 个字节而 body 只有 2 个比回 404 更坏。
      证据：`src/lib/media/output-access.ts`、`src/app/api/generated/[...path]/route.ts`
      （32 条用例，含「带 Range 也不许绕过会话与归属闸」那组）、`src/server/lib/range-request.ts`
      （18 条形状判据，四项门槛满档）、`src/proxy.ts`（接线与 matcher）、
      `src/app/api/film/bgm/route.ts`（无主前缀的来源）、`src/server/film/compose-film.ts`
      （`films/_tmp_<id>` 中间目录与 `films/<id>.mp4` 收口 —— 判据里那条 `_tmp_` 还原就是为它写的）。
- [x] **A14 `custom-nodes` 那条路由绕开了「按平台选 Python 解释器」的唯一判据，起 `py` 时不带 `-3`（已修 + 抽出内核，判据分层见末尾）**：
      原状是 `src/app/api/custom-nodes/route.ts` 在三处（`runDiscover` 的非流式循环、
      `runDiscoverStreaming`、`streamParse`）各写一份字面量 `["python3","python","py"]`，
      而 `src/lib/process/python-candidates.ts` 早已规定候选名、顺序与「`py` 必须带 `-3`，
      裸 `py` 是列出已装版本并退非零」。两条后果都落在**本应用的主要平台 Windows** 上：
      ① 顺序错 —— 判据给 Windows 的是 `["python","py","python3"]`（官方安装器落 `python.exe`，
      装 Store 版时常常**只有** `py`，`python3` 多半只是占位别名），路由却从 `python3` 起；
      ② 命中 `py` 那一档时不带 `-3`，起的是「列出已装版本」而不是「跑这个脚本」。
      用户侧表现是设置页「扫描自定义节点」显示 **0 个**，而界面上没有任何一句说是解释器的事。
      **修成的形状**：路由不再自写候选表，三处都取 `~/lib/process/python-run` 那份内核 ——
      `pythonAttempts(scriptArgs, platform?)` 给「顺序 + 每个候选的 argv」（转调上面那份判据，
      不在此重复表）、`isInterpreterMiss()` 把 `ENOENT` 与退出码 127 定成**同一个原因**、
      `forEachOutputLine()` 收走两处孪生的按行切分。§18.4 三选一取 `import "server-only"`。
      **动手时照出两条同族的更硬的缺陷**（立案那时无从看见）：
      ③ 真机上解释器缺位是 `error`(ENOENT) **之后还发一次 `close`**，而两个 `close` 分支
      原本没有「本档已交接」这一层 —— 那个压根没起来的进程的 `close` 会先把「0 个节点」
      定成答案并置终态标志，**第二个真跑成的候选随后被丢掉**。旧夹具在只给 `error` 时
      不发 `close`，所以这一形从来没有执行者；现在两条链各有一层 `handedOff`，
      并各有一条用例排的是 `error` + `closeCode: null` 那个真形状。
      ④ `streamParse` 的退避边界写成 `i < length - 1`（最后一个候选轮不到，那句原因不可达），
      且 `closed = true` 压在退避判断**之前**（一旦换档，下一档的 `close` 会在第一行守卫处
      返回，`done` 发不出来、流一直挂着）。现在数字边界整类消失：链的长度就是边界，
      越界由 `attempts.at(i)` 兜住；收尾标志只在「本次真要收尾」那一支里置。
      **判据的分层（本批的口径产出）**：平台字面量只住在 `src/lib/process/python-run.test.ts`
      —— `platform` 是形参，所以 Windows 的 `python → py → python3`、「只有 `py` 带 `-3`」、
      POSIX 的「没有 `py` 也就多不出 `-3`」都能被正面断言（真机只有一个平台，靠默认值就只剩
      一半判据在跑）；调用点的用例一律取 `pythonCandidates()` 当期望，**不抄第二份名字表** ——
      路由与用例同时写死同一串字面量时，两边一起错也一起绿，那就是 A14 本身的复现。
      变异四处、每处都有用例当场红：路由退回自写表（解析口四条含 `-3` 那条全红）／
      `pythonProbeArgs` 去掉 `-3`（内核与 `python-resolve` 那侧共五条红）／
      退避边界写回 `length - 1`（「每个候选都起过」红）／摘掉 `handedOff` 守卫
      （两条 `error→close` 用例红）。
      复算入口：`grep -c '"python3", "python", "py"' src/app/api/custom-nodes/route.ts` → **0**、
      `grep -c pythonAttempts src/app/api/custom-nodes/route.ts` → **4**；
      覆盖 `pnpm exec vitest run --coverage --coverage.include='src/app/api/custom-nodes/route.ts' src/app/api/custom-nodes/route.test.ts`
      （statements 93.96%，未盖到的区间里已不含解释器退避那一段）。
      顺带一处形状统一：探测口的 `stderr` 现在也按行切，一次多行警告不再挤成一条带换行的事件。
      台账关系：这是 **E5 / §12.18 / 硬规则 24**「地基已有、调用点没复用」的一次现实复发与收口。
- [x] **B1 capability 对回环通配源开满（已修）** —— [承接单 7166](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7166)：`src-tauri/capabilities/remote.json` 改为惰性模板（`local:false` + `remote.urls:[]`），由壳在主导航前用 Tauri 动态 ACL 按实际应用 URL 注入精确 origin（不再有 `127.0.0.1:*` / `localhost:*`），并把 `updater:default` / `process:default` 收窄为 `updater:allow-check` / `updater:allow-download-and-install` / `process:allow-restart`。判据：`src-tauri/src/lib.rs::remote_capability_tests` + `tests/tauri-remote-capability.test.ts`；边界口径见 [launch-and-build.md](../standards/launch-and-build.md) 的「应用自更新」节。
- [x] **B2 生产路径 expect/unwrap 已清干净** —— 逐处扫 `src-tauri/src`：生产路径原剩 2 处，现为 0。`Builder::build(...).expect`（可达：WebView2/配置异常导致装配失败）改为显式接错：写 `mark_launch_failed` 状态 + stderr 后 `exit(1)`，走可见失败出口而非无声 panic；`create_main_window` 内 `Url::parse("about:blank")` 回退链里的 `unwrap()`（不可达：两个候选都是静态合法 URL）改为 `Result` 传播到既有 `report_window_setup_failure`。其余 `.unwrap()` / `.expect()` 均在 `#[cfg(test)]`。原记「21 处 / 4 个文件行号」已漂到无法对应（以当前逐处扫描为准）。
- [x] **B3 `std::process::Command` 已定向：两类成文例外 + 回收补刀收成一处** —— [承接单 7168](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7168)：两类按定义不能经 `tauri-plugin-shell`（插件管的是它自己拉起的 `CommandChild`，也没有「跑脚本并等结束」的能力；保活拉起则要**逃出**插件会再挂上的 Job Object），规范已给成文例外（[launch-and-build §3.5](../standards/launch-and-build.md)，AGENTS 硬规则 3 摘要同步）。回收补刀原先在 `shell_launch.rs` 与 `lib.rs` 各写一遍命令构造，现收成唯一实现 `shell_launch::reap_command`（两处调用点只差 `extra_args` 与日志角色）。按现值的生产路径落点：`shell_launch::reap_command`（回收补刀）、`detached_spawn.rs`（保活拉起）、`lib.rs::reap_descendants_posix` 的 `pgrep`（POSIX 专属分支，属树回收实现）；其余 `Command::new` 全在 `#[cfg(test)]`（台账不再记行号 —— 行号每改一处就漂一次，记函数名）。判据：`reap_command_shapes_node_invocation`（命令形状 + 脚本不在场 ⇒ `None`）与 `detached_spawn` 的 4 条单测。
- [x] **B4 安装型部署回收退化（已修）**：`reap_process_tree` 在 `project_root` 为空（standalone 分发形态）时退 `reap_descendants_posix(pid)`（`src-tauri/src/lib.rs` 的 `#[cfg(unix)]` 分支），Windows 侧另有 `KILL_ON_JOB_CLOSE` job 兜底（`shell_launch::attach_sidecar_kill_on_close_job`）；`kill_sidecar` 是 `#[cfg(not(debug_assertions))]` 的 release-only 档，不是被排除。详见 `launch-and-build.md` §3.3 / §3.4。
- [x] **B5 sidecar 崩溃已重拉 / 带退避 / 有可见出口** —— [承接单 7169](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7169)，结论写进 [launch-and-build §4.5.6](../standards/launch-and-build.md)。选型 ①+② 组合（不是二选一）：**① 运行期崩溃带退避重拉** —— 首次启动挺过 grace 后挂 `supervise_sidecar`，`CommandEvent::Terminated` 连同代次与退出码通知监督线程；最多 4 次、退避 1/2/4/8 秒，每次终止旧 job 并经既有统一回收通道 `reap_process_tree`（`reap-process.mjs`）收旧树、换空闲端口、走既有单次拉起入口 `spawn_sidecar_attempt`，成功后导航主窗到新地址；健康存活 60 秒才清零计数；`kill_sidecar` 先置位 `SIDECAR_SHUTTING_DOWN`，关窗不误重拉。启动期 3 次换端口重试（`SIDECAR_PORT_ATTEMPTS`）仍是 supervisor 之前的独立阶段，不并行打架。**② 耗尽后进入终端态可见出口** —— `report_sidecar_restart_exhausted` 把含尝试次数 / 累计退避 / 排障入口的原因写进 `run/app-service-exit.json`，`mark_launch_failed` 写启动页失败态，并向主窗发 `shell:sidecar-restart-exhausted`，消息中心写下「应用服务已断开（自动重启失败）」（试了几次、原因、`run/app-service-exit.json` 与 `log/current/shell/shell.log`）；启动期三连早退同样改为 `mark_launch_failed`。**如实写的边界**：standalone 安装目录无检出（`project_root` 为空）时 `run/` 文件写不出去（既有边界），终端态只剩主窗事件与 shell 日志；崩溃时在飞的任务不接管（主窗重导航/重载后需重做）。判据：`src-tauri/src/lib.rs::sidecar_restart_tests` + `src/lib/shell/app-service-exit.test.ts`。
- [x] **B6 跨平台出包已验证（Linux 真跑了一次 `tauri build`）** —— 承接单 7170 的期望第一支已落地：Debian 12 / x86_64 / 8 核 16GB 本机跑 `pnpm tauri build --config src-tauri/tauri.updater-off.conf.json --bundles deb,rpm,appimage`（`tauri.conf.json` 的 `bundle.targets` 已收敛为发布平台 Windows 的 `nsis` + `msi`，Linux 本地自测必须显式传 `--bundles`），**三份 Linux 桌包全出** —— `ComfyAPP_0.2.0_amd64.deb` 130.5 MiB、`ComfyAPP-0.2.0-1.x86_64.rpm` 130.7 MiB、`ComfyAPP_0.2.0_amd64.AppImage` 216.9 MiB；包内 `usr/bin/node` 146.6 MB 就是 sidecar（`binaries/node-x86_64-unknown-linux-gnu`，`build-desktop.mjs` 按目标三元组命名的那份），`static/` 载荷 162.4 MB（2988 个文件）。读数与边界写进 [windows-and-cross-platform §9.3](../standards/windows-and-cross-platform.md#93-桌面壳的跨平台pnpm-tauri-build)。**边界如实写**：macOS 仍没跑过（GA 只打 Windows 包、没有 macOS 节点与签名凭据，见 desktop-packaging §7.7），要 macOS 桌包再生一条承接单；Windows 侧仍是唯一有签名凭据与发布节点的平台。
- [x] **B7 无 panic hook / 错误全 `String` 化（已修）** —— [承接单 7171](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7171)：`panic::set_hook` 1 处（`lib.rs::install_panic_hook`，`run()` 开头装）：panic 摘要直接落 `shell.log` + `shell-launch.log`，并把 `run/launch-status.json` 写成 `error` / `shellLaunchFailed` / `panic` 状态（不经过 `log::`，避免 logger 锁重入）；Tauri command 的 `Result<_, String>` 17 处 → 0 处，统一为 `shell_error::ShellCommandError { code, message }`（稳定 `shell.*` 词表 9 条，TS 侧 `src/lib/shell/shell-command-error.ts` 与 Rust 词表双向核对，启动页 `get_server_activity` 按 `shell.task_failed` 分支继续轮询）；按取舍不引入 `thiserror` / `anyhow`。**边界**：非前端 IPC 的 3 处 `Result<_, String>` 保留（`lib.rs::build_tray` 内部构建、`detached_spawn::parse_request` / `take` 的 CLI 参数解析）；启动页内联脚本只做最小 `code` 解析，不共用 TS 模块；旧壳 / 无 `code` 的纯文本错误继续走原降级路径。
- [x] **B8 退出无二次确认（已修）** —— [承接单 7172](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7172)：结论是**只在有在跑任务时**才在退出前确认，没任务保持「关主窗即退 / 托盘退出直接退」。判据钉在 `CloseRequested`（未开 `closeKeepTray` 那支）与托盘 `"quit"` 两处，共用 `intercept_exit_for_running_tasks`：在跑任务数 > 0 时拦下退出并向主窗发 `shell:exit-confirm-requested`，前端 `ExitConfirmGuard` 回声后弹确认框（「继续运行」默认聚焦 /「仍然退出」），2 秒未回声壳自动放行退出；在跑任务数由前端按 `/api/comfy/queue` 快照上报（`report_active_tasks`）。口径见 `launch-and-build.md` §1.9；单测 `src-tauri/src/lib.rs` 的 `exit_guard_tests` + `tests/check-file-structure.test.ts` + `src/lib/shell/exit-guard*.test.ts` + `src/components/exit-confirm/ExitConfirmGuard.test.tsx`。
- [x] **C1 license 合规已挂每日档、桌包已附 third-party notices** —— [承接单 7174](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7174)：工具早就在场（`scripts/devtools/license-sbom.mjs`，`pnpm sbom:generate` / `pnpm license:check`，用例 `tests/license-sbom.test.ts`），缺的是两格「没接上」。① **CI 执行者**：GA `daily.yml` 新增「第三方许可证合规（license:check）」step（`pnpm license:check`，预算 5m，门格总账 daily 段同批登记）——明确禁入许可（AGPL / GPL / SSPL / BSL / 非商业 / 专有）即红，unknown 只记账不阻断；`sbom:generate` 仍按需（它在 CI 上只产一份可下载清单，无判定面）。② **随包 notices**：`scripts/build/third-party-notices.mjs` 从已装 npm 生产依赖的许可证正文 + `Cargo.lock` 的 registry 包渲染 `THIRD-PARTY-NOTICES.txt`，`build-desktop.mjs` 的 §第三方声明 写进 `src-tauri/static`；产物层判据 `REQUIRED_PAYLOAD_FILES` 核它在位、两层顶层白名单同批放行（`tests/dist-artifact-hygiene.test.ts` 钉两侧同源）。依赖漏洞扫描 / 自动提单 / 自动升级候选都已在场（`dependabot-triage.yml` / `code-scanning-triage.yml` / `dependency-updates.yml`）。
- [x] **C2 `minimumReleaseAge: 0` 已取舍，决策记录在规范 §6.2** —— [承接单 7173](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7173)：保持 `0`。理由是冻结锁文件安装的形态下，年龄门槛会连**锁定版本**一起拒装 ⇒ 升级候选 PR 的 CI 当天必红，换来的不是多一层安全而是不可控红灯。补位面与残余风险逐层写在 [launch-and-build §6.2](../standards/launch-and-build.md)：① 锁文件冻结（`--frozen-lockfile`）② 升级只经人工评审 PR（`dependency-updates.yml`，分组读 `renovate.json`、不开 automerge）③ 已知漏洞扫描（`node scripts/gates/check-dependency-audit.mjs` 的「包 + advisory」棘轮、每日 Dependabot / code-scanning 巡检开单）④ 评审期可见性（`pnpm deps:diff` / `license:check` / `sbom:generate`）。**残余风险**：刚发布的投毒若正好被候选 PR 挑中且评审未识别，没有机械拦截。将来要收紧的最小路径（候选侧只挑 ≥ 门槛时长的版本 + 显式覆盖出口）也写在 §6.2。该键仍是 AGENTS 硬规则 2 的钉死项，改动前先读 §6，并在提交说明给理由。
- [x] **C3 `.env.production` / `.env.development` 未被忽略（已修）**：`.gitignore:53-55` 现为 `.env` + `.env.*` + `!.env.example`。
- [x] **C4 `Cargo.lock` 被忽略** → Rust 二进制依赖树不可复现。**已闭合（#4354，锁随 PR #4353 入库）**：`.gitignore` 摘掉忽略行、`src-tauri/Cargo.lock` 入库 —— shell-gate 的 `cargo test --locked`（#4317）在 fresh clone 上因此有锁可冻结；本机 cargo 1.98.0 / 1.99.1 双工具链 × 冷 `CARGO_HOME` × Linux target 实测 `--locked` 全过（#4356 为同一缺陷的重复单，已并入本条）。
- [x] **C5 `pnpm-workspace.yaml` 无 `packages:` 字段 —— 已闭合（判定：单包仓不需要）**：该文件自 pnpm 11 起同时承担项目级配置；缺 `packages:` 时 pnpm 12 把仓库根当唯一项目（`pnpm ls -r --depth -1` 实测只列根包，`pnpm install --frozen-lockfile` 与锁文件 `importers: .` 一致），不需要为了「补字段」去动这个钉死项文件。`sharp` 那半已被 `check-allow-builds` 实扫否掉（1113 个安装条目全覆盖、`sharp@0.35.5` 无 install/postinstall 脚本）。⚠️ 该文件是 AGENTS 硬规则 2 的**钉死项**所在（`minimumReleaseAge` / `allowBuilds` / `verifyDepsBeforeRun`）—— 动它之前先读规范 §6 并在提交说明给理由。
- [x] **C6 CSP 零风险硬化项已补；`script-src 'unsafe-inline'` 剩余项转单评估** —— [承接单 7176](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7176)：① **已补**：`next.config.js` 的 CSP 列表新增 `object-src 'none'`、生产档 `upgrade-insecure-requests`（dev 档不加，HMR 全跑明文回环、加它只有多一个变量；本机回环是 potentially trustworthy origin，浏览器不升级 `http://127.0.0.1:*` / `ws://127.0.0.1:*`，ComfyUI 页签与事件通道不受影响）、`report-uri /api/csp-report`；壳内那份 `tauri.conf.json` 同步补 `object-src 'none'` 与 `upgrade-insecure-requests`（壳内是 `tauri://` 页面，`report-uri` 相对地址会解析到不存在的 `tauri://localhost/api/...`，故只在 Next 一侧有上报落点）。上报落点 `src/app/api/csp-report/route.ts` 与其它写端点同一套闸（同源 + 限流），违规结构化写应用日志（不新开 `log/` 分区 —— 布局是 Node/Rust 两侧同形常量）。形状判据在 `tests/app-metadata-and-csp-shape.test.ts`（含「两处 CSP 同口径」与「report-uri 落点真实且挂了闸」），行为判据在同目录 `route.test.ts`。② **未做、已转单**：`script-src 'unsafe-inline'` 要 nonce / `'strict-dynamic'`，而 Next 的内联 RSC/hydration 脚本要求由代理层逐请求发 nonce，会推翻「CSP 在模块级算一次」的既有判据（同批改），壳内启动页那族还要单独给 hash —— 评估与实施见 [承接单 7454](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7454)。**不要只做一半**：给 `script-src` 加 `'strict-dynamic'` 却仍留 `'unsafe-inline'`，在支持前者的浏览器里等于把内联脚本全拦掉。
- [x] **C7 `poweredByHeader` 已关；`ignoreBuildErrors` 已取舍（不是缺口）**：`next.config.js` 现显式 `poweredByHeader: false`（不再回 `X-Powered-By` 指纹），形状断言见 `tests/next-config-security-headers.test.ts`。`typescript.ignoreBuildErrors: true` 保留，理由是双 TS 别名让 Next 内置检测认不出 alias 包；**类型正确性由独立 `tsc --noEmit` 门禁保证**（同一用例钉住「开关旁边必须写着这条出路」）。⚠️ `next.config.js` 的 `experimental.useTypeScriptCli: true` 仍是**钉死项**（AGENTS 硬规则 2），改配置前先读规范 §6。
- [x] **C8 `shadcn` CLI 留在 devDependencies（钉版本）；`@formkit/auto-animate` 已移除** —— [承接单 7178](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7178)：`shadcn` 是按需 CLI（`src` 零 import、`components.json` 驱动生成），钉在 `devDependencies` 以固定生成器版本（不用 `dlx @latest` 漂版本）；`@formkit/auto-animate` 经 `pnpm deps:unused` 实报且仓内零引用，已从依赖与 lockfile 移除。
- [x] **D1 日志无轮转无上限 —— 已闭合，且台账原描述本身是过时的（ISSUE #1611 阶段三 D 段盘点）**。
      **主通道**在 ISSUE #1326 就闭环了：一次启动一份文件（`<来源>-<YYYYMMDD-HHmmss>.log`）+ `pruneRuntimeLogFiles` 每来源留 20 份 + 用例 + 规范 07 §7.29 写明 ——
      台账那句「固定名 `app-runtime.log` 纯 append」说的**不是**主通道。
      真正的残留只有一处：`scripts/dev-launcher.mjs` 的 `appendRuntimeWarning()`
      仍按固定名 `app-runtime.log` 追加（壳过期 / pnpm 不匹配两条预检提醒发生在
      dev server 就绪**之前**，走不了 `POST /api/logs/app-runtime`）。
      它比台账写的更别扭，也**更值得修**：读侧把固定名认作 `startedAt: null`
      =「迁移前的全部历史」、排序恒最前，而保留策略删的是**最旧的那几份** ——
      于是它被当最旧的一份先删掉、再由下一次 `appendFileSync` 重建：
      「删除 → 重建」交替，**正在写的那一份被轮转逻辑当垃圾清掉**（静默丢日志）；
      同来源不足保留份数时它又一直追加、**没有上限**。
      **已修**：名字戳由 launcher 产出（它先于 dev server 存在）、经
      `COMFYAPP_LAUNCH_STAMP` 透传，`app-runtime-log.ts` 的 `writerFor()` 走
      `openRuntimeLogWriter(..., { reuse })` 续写**同一份**。
      判据：`tests/runtime-log-cross-language.test.ts`（两侧名字对拍 +
      「launcher 不再写固定名」）、`src/lib/log/runtime-log-pack.server.test.ts`
      （`reuse` 不让位到 `-2`）、`src/lib/log/runtime-log-file.test.ts`
      （`parseLaunchStamp` 的形态判据）。规范 07 §7.13 那段**已失真的描述**
      （说写方是 `scripts/dev-launcher.ps1` 的 `Write-ShellStaleRuntimeLog`，
      而该函数在代码里根本不存在）一并纠偏。
- [ ] **D2 日志级别不可运行时调整** —— [承接单 7179](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7179)：`LOG_LEVEL` 只在 `createPinoLogger` 构造期读一次（`src/lib/core/logger.ts`），运行期无调级别入口。
- [x] **D3 日志不出用户机器（已取舍：隐私边界，非缺口）** —— 判定为取舍并已落规范 [07 §7.33](../standards/07-日志系统.md)：本机单用户桌面应用，日志含工作流/提示词、本机路径、密钥形状与 ComfyUI 回执，与隐私契约（硬规则 17、07 §7.18.2.1 / §7.18.8 / §7.18.9）一致，不出用户机器是期望而非遗漏。三条写入面（`src/lib/core/logger.ts`、`src/lib/log/log-file-client.ts`、`src/lib/perf/runtime-collector.ts`）全部只落本机 `log/`、无远端 transport；导出/诊断/perf 三个 POST 都指向本机回环端点并回传绝对路径，排障出口完备。唯一获批的对外通道是 Sentry 崩溃上报（P0-3 / P0-4，等 DSN，只送崩溃事件、经 `beforeSend` 脱敏）；若将来要给日志加远端上报，与 Sentry 同批、不另立第二条通道。原开放态承接单随本判定闭环。
- [x] **D4 Sentry 上下文关联 —— 已收（用户上下文已补；离线缓冲已取舍，非缺口）** —— [承接单 7162](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7162)（与 P0-4 同单）：`src/sentry.edge.config.ts` 已随「无 Edge 消费者」删除（那半句无对象）；release（git sha）与 `initialScope.tags.app` 已在两端 `Sentry.init` 就位。
      **用户上下文（已补）**：本机单用户桌面应用，身份型 user（id / email / username）既是 PII 又对排障无意义，故不送；服务端 `src/sentry.server.config.ts::buildServerSentryTags` 只带零 PII 的 `run_id`（来自 launcher 透传的 `COMFYAPP_RUN_ID`，与 `log/runs/<日期>-<runId>` 及日志行前缀同源，拿不到不编值）。拿到一条 Sentry 崩溃后可按 run_id 翻回这一次启动的本机完整日志，把「远端崩溃」与「不出机器的本机日志」（D3）接起来，不新增外送数据。
      **离线缓冲（已取舍，非缺口）**：崩溃上报是后台静默的，断网丢一条对用户体感无优化；本机 `log/` 已落盘崩溃信息（07 §7.18.2），D3 已判定排障出口完备。自建离线 transport（落盘队列 + 联网重放 + 脱敏 + 产物卫生 + 容量上限）成本与隐私风险大于收益，不做。
      证据：`src/sentry.server.config.ts`（`buildServerSentryTags`）；`src/sentry.server.config.test.ts`；`docs/standards/07-日志系统.md` §7.33（D3）。
- [x] **D5 `/api/health` 的 CORS `*` 与回显运维命令 —— 已收窄（ISSUE #1611 阶段三 D 段）**。
      收窄的是 `*` 这一半：跨域放行现在只给**启动页那一族源**
      （`src/lib/shell/splash-origin.ts`，`tauri://localhost` /
      `http(s)://tauri.localhost`），且回显请求的源 + `Vary: Origin`
      （只给前者时，链路上的缓存会把第一个访问者的头复用给所有源 —— 白名单形同
      虚设，且是静默的）。
      **`*` 不能直接删**：启动页与 dev server 不同源，且它必须走 `mode: "cors"`
      才读得到**真实状态码**（`no-cors` 的 opaque 响应读不到，那正是历史「过早
      导航」的根因，注释写在 `src-tauri/splash-assets/index.html:611`）—— 删掉它
      会直接打坏启动页的就绪判定。所以出路是**白名单**，不是删除。
      「回显运维命令」那一半也修了：503 的 `hint` 此前带着**内部文档路径**
      （`docs/standards/launch-and-build.md §9.1`），而它经 `*` 回给任意源；
      现在改成对**它真正的读者**说的话（先说自己会好 —— 桌包首启的常规形态就是
      入口在零表时应用随包的 `schema.sql`；再给开发检出的 `pnpm db:push`），
      内部路径摘掉。判据：`src/lib/shell/splash-origin.test.ts`（6 条，含
      「回别的值等于放行」「前缀宽容是最经典的失效形态」两条）与
      `src/app/api/health/route.test.ts` 的跨域面 4 条。
- [x] **D6 自动备份 / 恢复工具（已落地 —— ISSUE #1611 拍板「口径照建议默认」）**。
      证据：`scripts/db/db-backup-core.mjs`（唯一实现）、`src/lib/db-backup/backup.ts`
      （服务端取用面）、`scripts/db/db-backup.mjs`（`pnpm db:backup` 手动档）、
      `src/app/(main)/settings/components/BackupSection.tsx`（设置页入口）；
      判据：`tests/db-backup.test.ts`（29 条）、`tests/db-backup-wiring.test.ts`
      （13 条，接线）、`src/server/api/routers/setting-backup.test.ts`（6 条）、
      `src/app/(main)/settings/components/BackupSection.test.tsx`（7 条）。
      `guide-database-backup.md` 那条手工路（关应用 → 复制 `db.sqlite` →
      **只带主库、不带 `-wal` / `-shm`**）仍然成立、也仍然是「手动档」的一种，
      但它把**时机与保留**留给了人判 —— 自动化等于替用户默认一个，而选错的形态是
      **「备份看着有了，真要恢复时那份已经不在或是坏的」**，比今天
      「知道自己没备份」更危险。**所以三种口径先由人拍，再实现**：

      · **① 备份什么时候做 —— 建议：只在「会动结构的同步之前」这一档自动做**，
        另保留手动档。
        这是**唯一一次失误不可逆**的时刻：`ensureSchemaCurrent` 的 `--force` 路
        （用户在确认弹窗知情后执行）跑的是**删列 / 重建表**（`db-schema-state.mjs`
        的 `riskyStatements` 白名单）。**拍板前它零备份** —— 这正是本条要治的。
        不选「应用退出时」：壳对进程树执行**整树强杀**（`ExitSection.tsx` 与
        `RunEvent::ExitRequested` 的回收路径），被强杀的进程没有清理机会 ——
        备份在「崩溃 / 强杀 / 任务管理器结束进程」这条路上**永远不执行**，
        而那恰好是最需要它的那条路。
        不选「常驻定时」：本项目**同一份 WAL 有两个进程在写**（内嵌 Next server +
        执行宿主，见 `sqlite-pragmas.ts` 头注），常驻写手会让 `SQLITE_BUSY` 的
        竞争面再宽一档（#1250 踩过）。
        不选「只在退出时」：同第一条，退出≠有机会跑代码。

      · **② 留几份、放哪 —— 建议：最近 3 份，落 `<应用根>/data/backups/`**。
        放这里的依据是**它已经就是本机私有状态的既定落点**：`data/app-settings.json`
        （`app-settings.server.ts:25`）、`data/llm-secret.key`（`llm/secrets.ts:25`）、
        `data/runtime-secret.json`（`standalone-runtime-env.mjs`）都在这层，
        `.gitignore` 收 `/data/`，`scripts/standalone-private-inputs.mjs` 的
        `PRIVATE_INPUTS` 还会把它从分发产物里剥掉。
        **为什么不放「项目根旁边」**：生产环境里 `process.cwd()` 就是**安装目录**
        （NSIS per-user 装到 `%LOCALAPPDATA%\<产品名>`，见 `reference-facts.md`），
        而**下次安装 / 更新会覆盖安装清单里的文件** —— 备份放那儿会被一次升级带走。
        为什么不落用户目录：那要把 `process.cwd()` 锚点收口的事提前做
        （`reference-facts.md` 记为「要收口 10 余处」，不属本条）。
        3 份的理由：迁移不常有，3 份足够覆盖「连着两次迁移都出事」，
        又不会让 `data/` 长成第二个库。

      · **③ 恢复入口给谁 —— 建议：设置页一个入口（选份 + 确认），但执行落在
        「应用没在跑」的那一刻**，不是点按钮的那一刻。
        理由是本项目**运行期会有多个进程同时持有这个库**：内嵌 Next server、
        执行宿主（`sqlite-pragmas.ts` 头注写的双写拓扑），以及用户可能正开着的
        Drizzle Studio（`DatabaseSection.tsx`）。运行期直接覆盖 `db.sqlite` =
        在别人握着句柄时换掉文件。
        建议形态与既有先例**同形**：`POST /api/schema/push` 那套三层守卫
        （相位不是 `stale`/`missing` → 409；已有一次在途 → 409；载荷不带
        `db-sync.mjs` → 404，且前端按 `canPush` 决定按钮显不显示）。
        所以「点按钮」只写一个**待恢复标记**，「真正换文件」交给启动链
        （`ensureSchemaCurrent` 同一个落点）—— 那个时刻天然满足「应用没在跑」，
        不用另造一把锁。
        只给命令为什么不选：`guide-database-backup.md` 的 §6 快速参考表已经是那条
        命令了，再造一条只是把手册搬到终端；而「回滚时应用正持有 DB」这件事
        没有因为入口是命令就消失，它只是**没人处理**。

      **实现时纠正了一处已写错的机制**（本条原文写的方案在**运行时不存在**）：
      原文说「复用 better-sqlite3 现成的在线 `backup()`」——可是
      **`better-sqlite3` 是 `devDependencies`**（测试基建用），生产运行时走的是
      **`@libsql/client`**（`dependencies`，`src/server/db.ts`），而它**没有
      `backup()`**（`Client` 只有 `execute` / `transaction` / `sync` / `close`）。
      热备份改用 **`VACUUM INTO`**，两条链都实测过（`@libsql/client` 与
      `node:sqlite`、WAL 模式下）：

      ```
      await c.execute("VACUUM INTO '<path>/backup.db'")
      → 产物单文件、`pragma integrity_check` 回 ok、表数据可读
      ```

      **落地形态与拍板的三条一一对应**：

      | 拍板口径 | 落点 |
      | --- | --- |
      | ① 只在会动结构的同步之前自动做，另留手动档 | `scripts/db/db-sync.mjs` 的 `if (force)` 支（`--force` 前）；`pnpm db:backup` |
      | ② 最近 3 份，落 `<应用根>/data/backups/` | `db-backup-core.mjs` 的 `BACKUP_DIR` / `BACKUP_KEEP` / `pruneBackups` |
      | ③ 设置页入口（选份 + 确认），换文件在「应用没在跑」那一刻 | `setting.backupRestore` 只写标记；`applyPendingRestoreAtBoot` 在三个启动入口、起 Next 之前 |

      **实现里的三条判据**（全部对着机器事实，「文件存在」一条都答不上来）：
      产物能被 `integrity_check` **读通**且表数 > 0（不是「文件存在」）；
      `-wal` / `-shm` **不进备份**（`VACUUM INTO` 天然如此，用例钉住）；
      库被占用 / 产物读不通时**给出可见出口**（硬规则 4），且备份写**临时名**、
      验完才改名 —— 中途失败不留一个「看着像备份、其实读不通」的文件。

      **两处刻意不做的事**（写在这里免得被读成漏了）：
      · **恢复不提供「就地换文件」** —— 运行期有多个进程持有这个库（内嵌 Next
        server、执行宿主、用户可能开着的 Drizzle Studio），就地覆盖是不可逆的
        数据事故。所以只有「登记 + 下次启动生效」这一条路；
      · **换文件之前必先给当前库做一份退路备份**，那一步失败就**不换**
        （宁可让用户重来，也不要把唯一的退路丢掉）。

- [x] **D7 版本号三处手工重复（均 {{app.version}}）—— 已闭合：不改「三处手写」，改为守住三者相等（ISSUE #1611 阶段三 D7）**。
      证据：`scripts/gates/check-app-version.cjs`（判据）、`pnpm check:app-version`（手动入口）、
      pre-commit D 组「产品版本号三处同步(D7)」。
      判据：`tests/check-app-version.test.ts`（12 条：三处相等 / 逐处读不出 / 形态非法 /
      `[package]` 段外不许命中 / 与 npm script 接线）。
      **为什么不合成一份来源**（本条原文暗含的那个方向）：三个文件都得各写各的 ——
      `package.json` 由 npm 读、`src-tauri/tauri.conf.json` 由 tauri-build **在编译期**读、
      `Cargo.toml` 由 cargo 读。让其中一个去 import 另一个，是在三个工具各自的清单格式里
      塞第四个语言；收益是省一次改三处，代价是每次升级都要赌那个语法还被支持。
      所以取向是**守住相等**（判据每次提交判一次），不是造第二份来源。
      **为什么必须有判据**：三处不一致**不报错**，而后果落在更新链上 ——
      `tauri.conf.json` 的版本是编译期内嵌的、也是 `tauri-plugin-updater` 判「更新新旧」的
      基准；只升 `package.json` 时安装包与更新判定还停在旧版本 ⇒ 用户看到「已是最新」，
      而实际发布的已经是新构建。三处**当时恰好相等**（所以错位还看不出来），第一次忘记升
      某处的那一刻起它就永久静默。规范见 `launch-and-build` §7.1.1。
      **判据刻意不判**「该不该升」「有没有比上次大」「changelog 里有没有对应条目」——
      那些是发布判断（§12.18：不为「该不该升」再写一个启发式扫描器）。
      顺带收了一处**第四种抄法**：`src/server/mcp/workshop-mcp.ts` 的 MCP
      `serverInfo.version` 硬编码了一个版本号字面量（= `{{app.version}}`），而它没有任何读者会核（客户端只把它显示出来）
      —— 改从 `src/lib/app-version.ts` 的 `APP_VERSION` 取（读 `package.json`），
      那三处由本判据守着相等。文档侧的第四种抄法由 `doc:check` 的
      `app.version` 事实拦（本行原文那个版本号就是这么被照出来的）。

### P2 — 成熟度与体验

- [x] **E1 受影响用例层看不见 readdir 自扫的判据** —— [承接单 7181](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7181) 已落判据：`scripts/gates/check-affected-readdir.cjs` 进 pre-commit D0（改到 `tests/**` 才对账），解析 readdir 的**目标**（仓库锚 / 派生变量 / walk 辅助一层 / 目录名数组），遍历真实仓库子树却没写 `@affected-source` 即红；只扫沙盒（mkdtemp/tmpdir）与「数仓库根清单」那一形刻意不判（边界写死在判据头，宁漏不误报）。本单同批把当时缺账的 35 份补齐声明，并把 `@affected-source` 登记进 `.declaration-readers.json`（读者 `affected-graph.mjs` ⇄ 本对账判据）。原记「`check:all` 只有 4 项」那半已过期（现为 18 项：10 在跑 / 8 按需），随本单一并删述。
- [x] **E2 覆盖率门槛是死配置**：根因比「test 门无 `--coverage`」还深一层 —— 即使加上，
      v8 在任何用例红时默认**清数据、不产出报告**，门槛照样一条都不判（实测全量 464 文件 /
      2 败 → `coverage/` 是空的，终端只看得见那两条红）。两处一起修：两侧门禁
      （`scripts/gates/quality-gate.mjs` 的 `GATES.test` 与 `scripts/gates/quality-gate.ps1` 的 `$Blocks`）
      的 test 门带 `--coverage`；`vitest.config.ts` 补 `coverage.reportOnFailure`。
      两条约束记在规范 §11.7：覆盖率只在**全量**这一档判（单文件跑 `--coverage` 会把其余
      路径按 0% 汇总、`thresholds` 每条都刷红），别挪进钩子的增量层。§11.13 补了
      「带 coverage」这个预算维度（`LogPanel.test.tsx` 45s → 120s，单跑实测 25.0s / 34.4s）。
      开门那一次抓到的 21 条真回退已按实测重基线，**欠的课转 E7**。
      证据：`scripts/gates/quality-gate.mjs`、`scripts/gates/quality-gate.ps1`、`vitest.config.ts`。
- [x] **E7 覆盖率棘轮开门即抓到的真回退（补用例清单，本批清零）**：E2 把门打开的那一次全量跑
      （465 文件全绿）当场报出 21 条不达标，已按 §18.6 逐条降到「实测向下取整到 5 的倍数」
      （**那一批当时用的口径；这条取整规则后来已撤销，现值一律看 `vitest.config.ts`，
      复算入口见 §18.6**），旧值与原因留在 `vitest.config.ts` 的 `coverage.thresholds` 注释块里。这不是并行档抖动：
      同一批文件**单跑**带 `--coverage` 得到一模一样的数字。欠的课按大头排 ——
      `src/lib/process/process-launch.ts` 行 17.9%、`src/lib/process/kill-process-tree.ts`
      行 29.1%（执行宿主那批新代码 + 平台相关分支）、`src/lib/log/log-file-client.ts` 行 23.5%、
      `src/lib/core/repository-task.ts` 行 70.6%、`src/lib/browser-storage.ts` 行 81.8%。
      补上对应用例后**同批**把门槛抬回旧值（只升不降）。
      · **process 那两项已清（这一格从「欠账」改成「还掉的方式」）**：低覆盖的原因不是缺用例，
      而是**用例只有在另一台机器上才跑** —— POSIX 判据组整组 `runIf(!win32)`，
      而 `process-launch.ts` 的 `spawnManaged` 四条拉起路径从来没被任何用例调过。
      补的是**判决面**：`ps` 报什么组号、`process.kill` 接不接受这个目标、该发哪条命令行，
      三件事全部注入，于是同一张表在两端机器上判同一个结论（真起进程数残留那组照旧留着）。
      本批两份文件实测：`process-launch.ts` 100/100/100/100（原 19.35/24.07/45.45/17.85）、
      `kill-process-tree.ts` 100/96.05/100/100（原 31.39/25/47.61/29.11）。门槛按**整目录**登记
      （这个 glob 里还有 #1327 下沉进来的 `executable-resolve.ts`，它的欠账是台账 E12 那一批的事），
      目录级实测 93.65/87.08/96.49/94.87 → 从 25/20/45/20 抬到 93/87/96/94。
      这一趟顺手照出并修掉三处「只有落笔时才知道」的事：
      ① `waitForDetachMediator` 的超时兜底**在调用那一刻就算好了**，于是超时那一路永远读回
      空 stderr —— 而「中介没退出」恰恰只在超时时发生，`Start-Process` 被拒的原因就只有这一路
      拿得到（`withTimeoutResult` 的口径写明 fallback 是值不是工厂，本处按口径改成超时后再算）；
      ② POSIX keepAlive 开重定向文件时，**第二个 `openSync` 抛错就漏掉第一个 fd**：
      父进程长期持有日志文件句柄（Windows 上表现为轮转与删除全失败），而调用方拿到的只是一句
      error；现在两条失败路径都关掉已开出来的那些；
      ③ 「目标的 PGID 与调用者相同 → 禁走组路径」这条防自杀判据，`readOwnPgid()` 的注释承诺
      「自身组读不到时视同为自身组」，**代码两处都没实现**（ownPgid 为 null 直接放行组信号）——
      异步版与同步版各抄了一遍这张表，所以一处修好另一处仍是旧的；现在收成
      `planPosixKill` + `executePosixPlan` 一份定义，两条入口只剩「拿结论发信号」。
      另记一笔：`killProcessTreeSync` 的 `mode:"image"` 凑出来的是 `/IM <pid>`
      （这张签名里根本没有映像名），现在明确拒绝并把该走的入口说清楚。
      余下的欠账**已清**（这一格从「欠账」改成「还的方式」，与上面 process 那两项同批口径）：
      按 E7 那一批学到的三分法定性，四档里只有两档是「缺用例」，另外两档各是别的东西 ——
      · `src/lib/log/log-file-client.ts` 20/0/20/23.52 → **缺用例**（整份模块零同名执行者，
      它此前只被 `use-settings-page.test.ts` 里一份**手抄的转发副本**间接盖到，见 E16）：
      补 16 条，四维满档。真正的判据面是**四个出口的四档失败语义**（抛 / 降级 `null` /
      收成 `{ok:false,error}` / 完全静默）—— 它们此前没有一行判据，任何一档被写成
      与另一档同形都不红；另钉游标契约（`offset=0` 是真实值而不是缺值、首轮不带 `bootId`）。
      ⚠️ 抬档的即时效果在本批就被看见：master 随后给同一份文件加了新出口
      `saveDiagnosticsPackage`，`check:all` 当场报
      「`log-file-client.ts` 95.23% 行 / 83.33% 分支不达门槛 100」——
      正解是同批补 4 条把它盖回满档（含「诊断打包不该带请求体」那一半，
      与 `saveLogExport` 的分工正落在请求形状上），**不是把 100 调回实测**。
      · `src/lib/media/video-queue-client.ts` 0/0/0/0 → **不是缺用例，是一份写在类型里的
      假保证**：行类型是 `RouterOutputs["task"]["list"]["tasks"][number] & { images?: … }`，
      注释还明写「路由 mapper 已不携带旧 `images` 数组（今天恒读 undefined）—— 这里保持
      optional，让现有查找行为逐字不变」。交叉类型只**加**列、永远不会发现线上少发一列，
      而它又标成 optional，于是那句 `find(im => isVideo(im.localPath))` 恒为 `undefined`。
      tsc / oxlint（零警告）/ 全量用例 / 覆盖率门槛**全绿**，用户那边是「视频队列每一条都没有封面、
      下载按钮一次都没出现过」。修法是两端一起动：服务端补发 `videoPath`（「这一行的视频
      产物在哪」只有握着产出行数组的它答得了 —— 首图按 `isCover` 取而落盘顺序是先 images
      后 videos，于是 `cover` / `mediaType` 两个字段都答成「图片」），客户端改读线上真实
      存在的列并逐行走 zod（与同族的 `history-panel-client` 同口径）。
      契约判据落在 `tests/task-list-wire-contract.test.ts`（已进固定清单）：镜像声明的每列
      线上必须真在发、期望值来自**同源往返**（真 router → 一次 JSON 传输 → 客户端），
      且 `videoPath` 少发时整行被判掉而不是 `.default(null)` 退化成「谁都没有视频」。
      · `src/lib/browser-storage.ts` 92.3/93.75/100/93.93 → **缺用例**两格：`removeItem`
      单独被拒（门槛注释原话「删失败只有 Safari 隐私模式那一种现场」只对「访问即抛」成立），
      以及 `writeCookieItem` 的属性串三件（编码 / `path=/` / 显式 `max-age`）此前只被别的
      用例顺带走过、从没按原文判过。补 6 条 → 四维满档。
      · `src/lib/core/repository-task.ts` 69.14/70.68/69.44/70.58 → **缺执行者的恰好是
      「另一个消费者」在用那几格**：状态栏两格（刻意跨归属，补上归属条件就永远读不到 host
      那片）、批量进度、SSE 轻投影（边界是「不含 `workflowSnapshot`」）、执行宿主的领取 /
      只读窥视 / 载荷读，以及「includeImages 且只给 skip」那条分页 —— 它此前只跑到
      「这一页是空的」，于是 `attachImages` 的真实装载一次都没执行过。
      实测 100/87.93/100/100：没盖到的分支是「行不存在 / 列缺值」的兜底，**没有**为凑 100
      去 mock 一种今天不存在的输入形状（口径同 E8 那批 `if (!dir)`）。
      门槛同批抬（只升不降）：`browser-storage` 80/85/80/85 → 100 四维；新增三条单文件门槛
      `log-file-client` 100、`video-queue-client` 100、`repository-task` 100/87/100/100；
      目录档 `log/**` 91/86/100/92、`core/**` 96/90/97/98、`media/**` 95/87/97/98。
      反向验证十条各红各的（服务端不再发 `videoPath` / 镜像补 `.default()` / `source` 不再
      换名 / 会话那条把异常冒出去 / 导出丢掉原因 / cookie 不编码 / delegate 接错方法 /
      轻投影拉回大列 / 装载不回 `images` / 排队数补上归属条件）。**其中一条是「非变异」**：
      `bootId ?? undefined` 改 `bootId ?? ""` 不红是**对的**（`withQuery` 对空串与
      `undefined` 都省略整个键，两种写法同结果）—— 变异必须自己有语义差别才算证据，
      这条与镜像列方向那条一起写进规范 §11.2.1。
      同批装机照出一条判据撞判据：那份契约测试要 import 真实 router，写在
      `src/lib/media/` 下会被 `tests/lib-server-imports.test.ts`（lib 不得依赖 server）拦下 ——
      正解是把它搬到 `tests/`，**不是往豁免清单里加一项**。
      · `src/app/api/custom-nodes/route.ts` 的 **GET 侧** 35/35/45/40 → **已清（E7 到此归零）**：
      26 条用例钉住 manifest / report 的读取与「按 (size, mtime) 指纹的摘要短路」，
      实测 77.95/70.96/83.33/80.8（余下没盖到的是 POST `streamParse` 里解析器 stdout 协议那几支，
      归下一批 —— 不为凑数造假事件）。同批改掉一处**守卫用错**：`isRecord` 认数组，
      于是根被写成 `[]` 的坏清单会被读成「解析过了、0 个节点」—— 而界面把「清单坏了」与
      「还没解析过」当两件事（E9 那一族「不同因同形」），`nodes` 写成数组时也不再拿元素数冒充节点数。
      变异七刀：退回宽松守卫 / `nodes` 按元素数 / 摘掉缓存短路 / **指纹取不到也缓存并命中**
      （这一刀必须同时改读侧 `stamp &&` 与写侧 `stamp !== null` —— 两者互为兜底，只拆一半
      行为上看不出差别，那种「变异」不算证据）/ 空扫描根也走热路径 / 报告读不出时伪造一份空报告 /
      探测缓存 TTL 写成近乎无限。
      装机时还照出**夹具自己的两处不隔离**：① 模块级 `discoverCache` 跨用例存活（TTL 5 秒），
      沿用同一个父目录会让后一条用例悄悄落进热路径分支 → 每条用例发一个自己的扫描根；
      ② `mockImplementationOnce` 的队列不被 `clearAllMocks` 清，上一条排完没用完的假子进程
      会漏到下一条（表现是「换个顺序就红」）→ 三个替身每条用例显式 `mockReset`。
      `mtime` 计数器也**不再每条用例归零**：指纹一样会让后一条用例的「第一次读」撞上前一条
      留下的摘要缓存，断言照样绿而那次读盘根本没发生。
      · `src/lib/workshop/media-source.server.ts` 36.95/31.57/33.33/39.47 → **已清，并照出一条
      真缺陷**：`mimeForExt` 收的是**扩展名**，而两个分支都把**整条路径**喂了进去
      （`mimeForExt(abs)` / `mimeForExt(new URL(src).pathname)`）—— 查表必然落空，于是
      这一层的 MIME **此前恒为 `image/png`**：一张 webp / jpeg 的参考图会被标成 png
      拼进 data URL 发给远程通道。它为什么藏这么久：唯一那一条本地用例的文件恰好就叫
      `img_0.png`，错误值与正确值撞在一起，**看着像测过了**——而 §11.2.1 要的「摘掉判据必须恰好
      相关用例红」在这一格根本不成立（把路径交给 `mimeForExt`，那条用例一个字都不改仍然绿）。
      修法两支都改成先 `extOfPath()` 取扩展名再查表（与 `contentTypeForPath` 同一把尺）；
      新增用例把「非 png 的产物」与「类型头缺失 / 不是图时按扩展名回落」钉住，
      另补 http 分支的超时信号、状态码文案、非 Error 的 reject 回落「未知错误」、
      24MB 上限、`file:` 之类 scheme 的拒绝、
      `readUpstreamJson` 的片段有界、`strField` / `intField` 的守卫档 →
      27 条、实测 95.65/92.1/100/100（两支按构造走不到的兜底没有凑数，理由写在门槛注释里）。
      变异五刀各红各的（把路径交给 `mimeForExt` 两支各一刀、摘掉 `clampText`、
      去掉超时信号、摘掉尺寸检查）。
- [x] **E13 Storybook 落地时自带的两条红：夹具在普通权限下必 EPERM + 一条 high 传递依赖（本批修复）**：
      发现路径与 E12 同一条 —— 另一批 rebase 之后跑 `check:all` 才看见：`tests/storybook-check-script.test.ts`
      七条**全红**，而红的不是判据是夹具：`symlinkSync(<仓库>/node_modules, <临时目录>/node_modules, "dir")`
      在 Windows 上需要开发者模式或管理员令牌，实测 `EPERM: operation not permitted, symlink …`。
      门禁本体完全能跑，红的只是「测试夹具搭不起来」——这一族本仓已经处理过两次
      （`tests/check-reformat-only.test.ts` 的 `symlinkSafe`、`tests/dist-artifact-hygiene.test.ts` 的
      `symlinkDir`，两处各自写了「为什么要分平台」的注释），**但第三份没抄到**，于是同一个理由
      散在三处、第三处漏了。收成 `tests/helpers/symlink-dir.ts` 一处（Windows 走 NTFS junction，
      不需特权且不跨机跨卷；POSIX 忽略 type 参数，行为不变），三处一起改吃它。
      第二条是 `webpack-dev-middleware` 的 high 路径穿越（advisory #1240027，`publicPath` 不以 `/`
      结尾时），经 `@storybook/nextjs > @storybook/builder-webpack5` 传递进来，而 Storybook 10.6.1
      把自己的 range 钉在 6.x —— 不动到它，审计判据就一直红。走 audit 自己给的出路 ①
      （`pnpm-workspace.yaml` 的 overrides 到修复版 7.4.5）而不是 ②（登记进基线 = 棘轮的后门）。
      这是 overrides 块里**唯一一条跨 major**，理由与代价都写在那一行旁边：受影响面只有组件工作台的
      dev server（本地预览、不对外提供服务）。验证走的是它真正干活的那一面而不是「装得上」——
      `pnpm storybook:build` 出件，`pnpm storybook` 起 dev server 后 `/`、`/iframe.html`、
      `/index.json` 全 200（后两个正是 wdm 从内存文件系统 serve 的），`pnpm why` 只剩 7.4.5 一个版本；
      收摊用 `scripts/reap-process.mjs` 杀整棵树。
      证据：`tests/helpers/symlink-dir.ts`、`pnpm-workspace.yaml`（overrides）、
      当时对应的 changelog 碎片（已随归档清理）。
      **后续（ISSUE #3372）**：那条链本身没了 —— 组件工作台从 webpack 版框架
      （`@storybook/nextjs`）迁到 vite 版（`@storybook/nextjs-vite`），
      `@storybook/builder-webpack5` 与 `webpack-dev-middleware` 一起离开依赖图
      （`pnpm why webpack-dev-middleware` 现在是空输出），于是本条那条
      `'webpack-dev-middleware@6': '7.4.5'` 的 override **随之删除**
      （留着一条不再命中的 override = 给一个不存在的包钉版本）。
      本条保留在台账里是因为它记的是**当时那次的因果**（为什么当时非要走
      override ① 而不是登记进基线），不是「现在还有这个问题」。
- [x] **E12 新落地的跨平台判据在开发机上「只能为不可能红而绿」：`executable-resolve` 的 POSIX 那几档（本批修复）**：
      发现路径是台账 E7 那一批 rebase 时撞上的 —— `99323be7`（ISSUE #1327，控制台起进程前先解析可执行形态）
      落进 master 时带着**它自己的 5 条红**：`executable-resolve.test.ts` 4 条 + `console-run.test.ts` 1 条，
      在 Windows 开发机上单跑也红（先按 §13.6.2 用 `git stash` 复算过干净基线，确认不是从我的改动来的）。
      根因不是业务错，是**判据的输入没能全部注入**：模块把 `platform` 做成了参数（于是可以「假装是 linux」），
      但「这个候选起不起得来」那一步仍然问真机器。实测本机：`fs.accessSync(X_OK)` 对
      0o755 / 0o644 / 0o444 / 0o000 **一律通过**（Windows 不参与判断执行位），而把真 `.exe` 改名成
      无扩展名再 spawn 得到 `ENOENT`（CreateProcess 不认）—— 于是「有执行位的脚本跑得起来」
      「文件在但没有执行位」这两档在本机只有两个下场：整组 `runIf(!win32)`（这台机器上零执行者，
      正是台账 E7 记的形状），或者**为它本来就不可能红而通过**（更糟：绿灯是假的，
      「候选存在但不可执行 → null」那一条当时就是这样绿的 —— 它跑的是 ENOENT 那条完全不同的路径）。
      修法是补上缺的那一个注入点（口径同 `kill-process-tree.ts` 的 `COMFYAPP_TASKKILL`）：
      `UsabilityProbe { access, spawn }` 进 `WhichCommandOptions`，默认值就是原来那两句真调用，
      生产侧两个消费方（`console-run.ts`、`scripts/launcher-core/shell.mjs`）零改动；
      Windows 那几档**不注入** —— 批处理不起、`.ps1` 落宿主、MZ 头当二进制在本机是真造得出来的，照旧问真机器。
      顺带修掉那条大小写：候选名是拿 `PATHEXT` 拼的，而系统那份默认大写（`.COM;.EXE;…`），
      于是解析结果可能是 `node.EXE` —— spawn 无所谓，但这一份路径会回显在控制台、也会写进日志，
      而用户拿它去比对与点开时对不上；现在命中后向目录本身要一次真实大小写（POSIX 大小写要紧，原样返回）。
      证据：`src/lib/process/executable-resolve.ts`（`UsabilityProbe` / `onDiskName`）、
      `src/lib/process/executable-resolve.test.ts`（`posixHost`）、`src/lib/console/console-run.test.ts`。
      变异检过两刀：让注入的探针失效（恒问真机器）→ POSIX 那 4 条红；去掉大小写归一 → 控制台那条红。
- [x] **E11 `check-format.cjs` 的 fail-open：prettier 没跑成时被读成「全库干净」（本批修复 + 判据）**：
      发现路径不是「有人投诉格式」，而是另一条批次的提交门槛红了 —— `tests/check-format.test.ts`
      里三条「期望门禁拦住」的用例在钩子的多 worker 批次里稳定红，而**串行单跑全绿**。
      用一次性沙箱探针量到底（按用例的方式搭临时仓、直接打印子进程的 status/stdout/stderr）：
      沙箱里 `pnpm exec prettier` 报
      `ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL — Command "prettier" not found`，**退出码 1、stdout 为空**；
      而脚本的判读是 `const code = res.status ?? 1; if (code !== 0 && code !== 1) exit 2;`
      —— 1 是「有差异，清单在 stdout」的合法码，于是空清单被读成
      `未过 prettier 0 个文件（基线 0 个）` + `[format] OK` + **exit 0**。
      后果：依赖没装 / pnpm 形态选错 / 任何让 prettier 起不来的机器上，这道棘轮**静默放行**，
      而钩子那行 `[ok] ── check: oxfmt 格式棘轮` 一个字都没说。与台账 E10
      （清单顶穿命令行上限，「组 C 红但零执行」）是同一族：**门禁的失败表现必须与
      「跑过了且没问题」不同形**；本条更糟的一面是它连红都不红。
      修法（三条出路全部 fail-closed）：入口解析不到 → exit 2；被信号终止（`status === null`）→ exit 2；
      **退出 1 却一行都没列出来** → exit 2 并附 stderr。取 prettier 不再经 pnpm 层
      （`node <本地 node_modules/prettier/bin/prettier.cjs>`，取不到才报错），
      缓存从机器全局 `os.tmpdir()/comfyapp-prettier-cache` 换成本检出的
      `node_modules/.cache/prettier-gate.json`（用例并发搭沙箱会共用同一份缓存；
      实测那条路径最后是一份 1.6 MB 的 JSON 文件 —— prettier 3.9 的 `--cache-location`
      本来就是**文件**语义，我第一版按「它该是目录」写的检查因此是错的，已撤）。
      判据：`tests/check-format.test.ts` 加两条（21 → 23）——「入口取不到 → exit 2 且输出里
      不许有 `[format] OK`」「假入口退 1 不落一行 → exit 2」；用例改由
      `COMFYAPP_PRETTIER_ENTRY` 这条接缝借真实仓的 prettier（沙箱里没有 node_modules），
      夹具里那份 `launcher-core/` 拷贝随之删除（脚本不再动态 import 它）。
      变异实测：把「退 1 且空清单」那条规则短路 → 恰好新用例红，其余 22 条绿。
      同族两处**已核、形态本来就安全**（写在这里免得下批再找）：`check-reformat-only.cjs`
      用 `if (res.error || res.status !== 0) → 失败`，且批量失败时退回逐文件 stdin 兜底；
      `run-tests.mjs` 判 `result.error` 并透传退出码。
      证据：`scripts/gates/check-format.cjs`、`tests/check-format.test.ts` 与 13 §13.5 的「格式判据（现名 oxfmt）是硬闸」那条。
- [x] **E8 router 层 19 处裸 `throw new Error` —— 业务分支在客户端表现成 500（本批清零 + 升成硬闸）**：
      tRPC 对**非 `TRPCError`** 的抛出按内部错误归码，所以「分类不合法」「项目没生产数据」
      「slug 重复」这些本来该是 4xx 的分支，到 caller 边界是 `INTERNAL_SERVER_ERROR`
      （实测：修前的 `film.detail` 拿到 `TRPCError: Film not found { code: 'INTERNAL_SERVER_ERROR' }`）。
      后果三条：① A2 / A3 / A12 的「越权与不存在同形」在**状态码这一层没成立** ——
      别人的资源与不存在的都回 500，看着一样纯属巧合，任一侧改动就分叉；
      ② 客户端拿不到能分支的码，界面只能显示「出错了」（硬规则 4 的「用户可见出口」缺半句）；
      ③ 一次正常点击进 `trpc_error` 警告日志，把业务分支当故障报。
      **逐处判意图，没有机械替换**（19 处 / 7 个文件）：
      | 分支 | 码 | 为什么 | | --- | --- | --- |
      | 那一行不存在 / 别人的行（`project` 3、`task` 2、`generate` 1、`workflow-model.rename` 1、`run` 写回 1） | `NOT_FOUND` | 越权与不存在同形，不给探测 id 用 |
      | 输入形状不合法（`material` 6：分类不在枚举 / 文件名清洗后为空 / 路径越界） | `BAD_REQUEST` | 是请求方的错，与服务端故障必须分开 |
      | 名字撞车（`skill` slug、`workflow-model` 重命名目标） | `CONFLICT` | 「与现存数据冲突」既不是不存在也不是故障 |
      | 前置数据没准备好（`run.start` 无生产数据、`generate` 空 rawJson） | `PRECONDITION_FAILED` | 文案是**下一步该做什么**，归到 404 就把可行动的提示判没了 |
      同形的两半都要判到：别人的行与不存在的行必须**同一个码 + 同一句文案**，
      所以判据取整个信封（`tests/helpers/trpc.ts` 的 `errorEnvelope()` 把码与消息一起取出再比），
      不是 `rejects.toThrow(原文)` —— 只比消息时 500 与 404 可以同文案，那条口径就成了
      一句没有判据的话（⑨ 第一刀的 `material` 用例正是这样漏的：**覆盖率满档不等于每个维度都被判过**）。
      **防线是 lint 而不是新的 `check-*.cjs`**：`oxlint.parity.config.mjs`（判决配置）给
      `src/server/api/routers/**/*.ts` 上了 `eslint-js/no-restricted-syntax`
      （selector `ThrowStatement > NewExpression[callee.name!="TRPCError"]`，自定义错误名也在拦；
      规则条目在 `scripts/lib/oxlint-parity-overrides-b.mjs` 的 router 那一档），
      B 组 / 平台「ESLint 零警告」那一格每次提交都跑、直接指到行号。它自己的用例
      `tests/router-error-envelope.test.ts`（已进固定清单）判三层：**存量为零**（扫真源码、
      先过 `stripComments`）、**扫描面非空**（路径写错时「零命中」长得像「都修好了」）、
      **selector 真的会响**（经 `tests/helpers/oxlint-probe.ts` 起真 oxlint 小配置验：
      裸 Error 与 `new TypeError` 报、`new TRPCError` 不报）—— 「配置写在」与「配置在跑」是两件事，§11.7 同源。
      判据：新增 `skill.test.ts` 8 条 + `workflow-model.test.ts` 11 条（这两个 router 第一次有执行者，
      三个码各不相同 + 幂等早退不该抛错 + 不越权改别人的行），另有 `generate` / `run` / `material` /
      `project` / `task` 五处原有用例从「比消息」升级成「比信封」。反向验证：把任一码改回裸 Error
      → lint 与用例双红；把 `errorEnvelope` 退化成正则比消息 → 「同形」那条红。
      **没在本批做的**：`run.ts` 的覆盖率没进门槛（它的分支大头在别线的工坊编排里，本批只动到错误信封）；
      `workflow-detail` / `workflow-mutations` 的 `message: "Workflow not found"` 是**英文文案**
      （码已经对，属另一条口径，见 `docs/standards/03-样式与-tailwind.md` §3 的文案一致性层）。
      **一处门槛按实测下调并已留痕**：`material.ts` 的 `lines` 100 → 95（同文件
      `statements` 90 → 95、`branches` 75 → 80 顺带收紧，净一降两升）。原因是那两处
      `if (!dir)` 拆成多行 `TRPCError` 之后，不再被「条件行」顺带盖住 —— 它们本就是
      **不可达的防御分支**（`scope` 过 `sanitizeScope` 的字符白名单、`folder` 是枚举，
      `folderDir` 的包含断言因此不可能失败），留着是给「以后有人放宽那两条校验」兜底。
      **没有 mock `folderDir` 把数字凑回 100**：那测的是今天不存在的输入形状，数字好看而判据是空的
      （口径同 §18.6「门槛取实测、旧值与原因写在注释里」）。
      证据：`oxlint.parity.config.mjs`、`scripts/lib/oxlint-parity-overrides-b.mjs`、`tests/router-error-envelope.test.ts`、`tests/helpers/trpc.ts`、
      `src/server/api/routers/{material,project,task,generate,run,skill,workflow-model}.ts`。
- [x] **E9 应用事件通道「只剩一端」—— 装成对判据并逐条处置三条死端（本批）**：
      `~/lib/app-events` 把事件名与载荷类型收在一张表里，但表管不到**有没有人用这一行**。
      两种坏法全是静默的：派发方没了而监听器还挂着（表现是「界面该刷新的时候没刷新」，
      注释却继续写着「某某按钮会通过它请求打开详情」，后来人顺着注释找不到触发源，
      然后以为是自己看错了）；订阅方没了而广播照发（更隐蔽 —— 代码照常执行、什么都没发生）。
      判据：`tests/app-event-pairing.test.ts`（固定守护清单 18 → 19 条）。认两种写法
      （字面量与 `export const X = "a:b"` 的常量间接形态 —— 库里真有一处这么派发，
      只认字面量会误报，而误报一片的判据会被当噪音关掉，那比没有判据更糟）；
      **测试文件不算任何一端**（口径同 E3′：只有用例在调的口不是安全，是可以烂掉而没人红）；
      定义处自己不算端；先过 `stripComments`（注释里举例提到事件名不是派发）。
      装机实测到的存量三条**逐条处置在同一次提交里**：
      ① `open-task` 只有订阅（`use-history-list` 里那条 `useEffect` 与表行删除；
      `openDetail` 仍由列表行点击调用，功能面没动）；
      ② `comfyapp:local-workflows-path-changed` 只有订阅，且它对应的 `.env` 覆盖项
      早已被「设置里的 ComfyUI 安装路径推导」取代（`getLocalWorkflowRoots` 读 `readEnvVar`，
      全仓没有 UI 写它）—— 连它那份**替不存在的链路背书**的用例一起删
      （`use-workflow-library.test.ts` 里「目录配置变更事件会触发重新拉取」那条自己
      `dispatchEvent(new CustomEvent(...))` 造出派发方，于是永远绿：口径同 §11.2.1
      「断言在替缺陷背书比没有断言更糟」）；
      ③ `custom-nodes:updated` 只有派发（`refreshCustomNodes()` 每次解析完都发，
      而它的订阅侧 —— 画布的添加节点菜单 —— 已不在库里，`getAllNodeTypes()` 如今零消费方）。
      **本批没修的那一条点名留下**：注册表刷新现在**确实没有**通知通道，
      「从设置面板解析出新节点后，视图要硬刷新才看见」是现状；补它必须连订阅侧一起补
      （判据会拦只有派发的那一端）。**→ 已由 E14 补完，且补的时候发现下游还断着一条死地址。**③ 的删除让 `refreshCustomNodes` 的
      `catch { return 0 }` 第一次有了日志 —— 「刷新失败」与「manifest 里零个节点」
      在调用方看来同形，那行 `console.error` 是唯一能分开的痕迹。
      ⚠️ **同时量到 P61 的一处豁免过宽**（本轮没改，属他人判据）：
      `check-ui-primitives.cjs` 的 P61 对「已经 import 了 app-events 的文件」整份跳过，
      于是那样的文件里再裸写 `new CustomEvent("a:b")` 不计数。实测本批只在被删的那份
      测试里见到这一形态，暂无生产侧实例；精确化方向是「按调用点豁免」而不是「按文件豁免」。
      证据：`src/lib/app-events.ts`、`tests/app-event-pairing.test.ts`、
      `src/config/custom-nodes.ts`、`src/components/studio/{history/hooks/use-history-list,workflow-library/hooks/use-workflow-library}.ts`。
- [x] **E14 E9 没修的那一条补完了 —— 补的时候才发现它不是「缺通知通道」，是整条灌入链断在一条死地址上（本批修复 + 两条判据精确化）**：
      E9 点名留下的那格（「注册表刷新确实没有通知通道」）按产品决定要补。动手补订阅侧之前先核了一下
      `refreshCustomNodes()` 读的那个地址，结果比欠账本身更糟：**`/api/custom-nodes/manifest` 没有 handler** ——
      它在 `ab12a551` 那次基线迁移里被删掉，而客户端两句 `fetch` 活着留下了，于是
      `if (!res.ok) return 0` 每天都命中 404，注册表恒空、设置面板的预览卡恒空。
      **先把灌入源补回来，再谈通道**：没有灌入源，通道只是把「空」广播一遍 —— 这也是 E3‴ 那条判据
      本该在这里响却没响的原因，见下面第二条。
      本批做的三件（一件都不能单独算修完）：
      ① **落点**：`src/app/api/custom-nodes/manifest/route.ts`（要登录 —— 清单里带
      `packages[*].path` 与 `sources`，那是机器画像，口径同 A13；`private, no-store` ——
      这条链的正确性就是「刚解析完必须拿到新的一份」，任何中间缓存把旧清单当新答案就是本次事故的形状；
      `runtime=nodejs` + `dynamic=force-dynamic`）。
      ② **三相比两相**：新增 `src/lib/comfyui/custom-nodes-manifest.server.ts`，把「路径 + 指纹 + 读法」
      收成一处（摘要端点与清单端点原本各写一遍就会分叉，同 §12.12 的 `firstframe.ts` 学费），
      并把旧的「有 / 没有」两相加回第三相：`missing`（还没解析过，正常冷启动 → 404 + 稳定码）
      / `unreadable`（读盘故障，真故障 → 500 + errno）/ `ok`。
      客户端按相分档说话：`not-parsed` 不写错误日志（用户的正常首屏不该刷成错误流水），
      `unauthorized` 与 `unreachable` 必须留痕。**为什么值得单独立一相**：`0` 既是
      「解析器确实一个自定义节点都没找到」的合法结果，也是「没清单 / 没登录 / 读不到」的返回值，
      这两类在界面上同形就是本次事故的全部。
      ③ **通道两端同批**：`comfyapp:custom-nodes-updated` 的派发在 `recordRegistry`（结论没变不广播、
      失败档不涨版本号），订阅在 `src/components/studio/canvas/use-custom-nodes-registry.ts`
      （`useSyncExternalStore`，快照读补上「最早那次灌入发生在挂载 effect 里、那一刻订阅还没建立」那一格），
      接在 `FlowNode` 上 —— 它是 `React.memo` 的，父层重渲染穿不进去，而它下面读的正是那两个
      **就地替换**的可变 map，所以「解析完不重进页面就不更新」是结构性的。
      判据侧的两条精确化（都是「判据在场但抓不到」这一族，比缺判据更贵）：
      ④ `tests/app-event-pairing.test.ts` 原来只要求「派发与订阅两处计数都非零」，
      于是**同一个文件里自己发自己听**也算两端齐全 —— 现场表现与「订阅方没了」一模一样，而静态上看不出。
      改成「存在一对**不同文件**的两端」，并留一条不误报的反证（派发方自己也订阅一条是常见形状，
      只要另有外部订阅者就不许报）。派发与订阅刻意分家就是这条口径的落地形状。
      ⑤ `tests/rest-endpoint-targets.test.ts` 原来按语法豁免「前一位是 `}`」的地址，理由是「那是 ComfyUI /
      Ollama 的接口」—— 语法上说得通、语义上漏：`` `${base}/api/custom-nodes/manifest` `` 前一位也是 `}`，
      而它是同源地址，本次事故正是从这一格躲过去的。改成**默认判、按整条规范地址登记放行**
      （新增 `UPSTREAM_SERVICE_ADDRESS` 十条：ComfyUI 的 prompt / history / view / upload / interrupt /
      object_info / models，Ollama 的 tags / version），吃与 `NON_REQUEST_ADDRESS` 同一套双向陈旧判据
      —— 哪天本应用在同名路径上立了 handler，登记表会红，逼人重看「这条到底是谁的」。
      **变异证明（两条都是「改了判据必须看得见」）**：把补回的 `manifest/route.ts` 挪走再跑判据
      → 「每条地址都要有落点」与新增那条「`}` 形态确实被判到了」**双双红**（旧判据下这一步全绿，
      这正是本次要买的收益）；自环那档由合成反证覆盖（`virtual/e.ts` 一处发一处听 → 报「只有自环」）。
      覆盖率：四个新出口 `lines/functions/statements/branches` 全 100，`coverage.include` + `thresholds`
      **两处同批**登记（`custom-nodes.ts` 与读盘那层原本各缺三到四支形状回落 —— 整条为 `null` 的节点、
      没有端口的节点、没有 `nodes` 字段的清单、抛上来没有 `code` 的 Error，全是解析器版本漂移的真形态，
      不是凑数）。
      证据：`src/app/api/custom-nodes/manifest/{route.ts,route.test.ts}`、
      `src/lib/comfyui/custom-nodes-manifest.server{.ts,.test.ts}`、`src/config/custom-nodes{.ts,.test.ts}`、
      `src/components/studio/canvas/use-custom-nodes-registry{.ts,.test.tsx}`、
      `src/components/studio/canvas/WorkflowNode.tsx`、`tests/{app-event-pairing,rest-endpoint-targets}.test.ts`、
      `vitest.config.ts`。
- [x] **E10 提交门槛的 C 组「红但不是用例红」：清单顶穿平台命令行上限，vitest 根本没起（本批发现并修）**：
      同一次提交里撞出来的，值得单独立一条 —— C 组原本是 `pnpm exec vitest run --maxWorkers=4 $files`，
      清单是**位置参数**、长度随改动面线性增长。改 22 个文件的那一批算出 **229 个用例 / 10840 字符**，
      而 `pnpm exec <bin>` 在 Windows 上经 `.cmd` shim，那条链的上限是 cmd.exe 的 **8191 字符**：
      进程没起，stdout 只有一行 GBK 乱码（「文件名或扩展名太长」），钩子只说「组 C 失败」。
      危害不是「被拦」，是**它长得像任何别的东西** —— 判据在场、跑了 0 个用例、退出码非零而
      原因读不出；改动面越大的提交越容易撞上，也就是治理线自己的批次最先撞。
      与本台账反复记的「绿 ≠ 跑过」是同一族的两面：**红也 ≠ 跑过**。
      修法与判据：启动那一步交给 `scripts/affected-tests/run-affected-tests.mjs`（`spawnSync(process.execPath,
  [vitest 的 ESM 入口, …])`，不经 cmd 层，上限回到 Win32 的 32767），按 24000 字符预算
      **分块**且「宁可多起一次也不丢用例」；入口走 `require.resolve("vitest/package.json")` +
      `bin.vitest`，不写死 `node_modules/vitest/…`（pnpm 布局下顶层只是链接）。
      判据 `tests/affected-launch/launcher-chunking-and-load.test.ts`（由原单文件拆分；固定清单 19 → 20）钉四件：分块后**并集等于输入
      且顺序不变**、每块在预算内（单条就超预算时点名红，不许静默跳过）、启动器没有 `shell: true`
      也不出现 `pnpm exec vitest` / `npx vitest`、钩子里 C 组确实指向该入口（配合成旧写法反证）。
      两次变异各红各的：把钩子换回旧拼法 → 恰好那条钩子文本判据红；把最后一块丢掉 → 三条
      「不丢用例」的判据一起红。
      ⚠️ **与同批落地的 `tests/doc-check-hook-wiring.test.ts` 对齐过一次口径**（规范 13 §13.5.25：
      「在场判据要解析、不要 `toContain`」——把钩子里那行前面加 `# ` 注掉，行内仍含同一段
      字面量，`toContain` 照样命中）：本判据原先正是 `hook.toContain("scripts/affected-tests/run-affected-tests.mjs")`，
      而本文件上方的机制说明里也写着这个文件名，**在注释上命中**是分不出「在执行」与「已静音」的。
      现在按 `run_group C … sh -c '<body>'` 解析出实调用体、剔掉行首是 `#` 的行再断言，
      并补一条「注掉那一行」的反证（实测恰好那一条红）。同一次对齐还保住了钩子注释里那句
      计数陈述 —— 它后来（ISSUE #5473）被**删掉**了：那个数只留 `run` 步骤行一个主人，
      写进散文就要人工同步两处、并行分支合并必冲突。
      ⚠️ 顺带量到但**本批没动**：`.githooks/pre-commit` 的注释里有硬日期
      （`2026-09-22 并行化重排`）—— R10「注释禁止历史流水」只扫 `.ts/.tsx/.css`，shell 脚本
      在判据面之外；要把这类落点也管住，得先给 R10 加扫描面而不是逐处手改。
      证据：`.githooks/pre-commit`、`scripts/affected-tests/run-affected-tests.mjs`、
      `tests/affected-launch/`（由原单文件拆分）、规范 13 §13.5.25。
- [x] **E3 服务端集成覆盖收口：判据从「router 有没有测试文件」升到「每条 procedure 有没有执行者」（本批）**：
      台账从 13/16 走到这里，最后 3 个零执行者的口（`customNode` / `user` / `post`）
      **没有一条被补成测试** —— 给死口写用例等于把它焊死。逐条定性后删除：
      · `customNode.list`：`nodes` 写死成 `[]`（真正的 manifest 读取在 REST
      `/api/custom-nodes`，同一份数据两个门、tRPC 这一个是假的），并把
      `getSettingsSync()` **整包**回给客户端（本机安装路径 + 全部开关状态），零消费方；
      · `post.getLatest` / `post.create`：T3 脚手架示例。源码注释自称「OWASP A01：列表与
      读取都要求已登录」，而 `loginRequired` 默认 `false` ⇒ `authedProcedure` 回落演示用户
      ⇒ 那句「要求登录」在默认配置下等于没写；`getLatest` 也没有 `createdById` 过滤，
      是跨用户读。零消费方；
      · `user.me`：客户端取会话走的是 better-auth 的 `authClient`（当年的登录页，已随登录流程
      删除），这口从没有被调用过。
      **判据落在挂载动作上**（`tests/trpc-surface-executors.test.ts`，已进
      `FIXED_STRUCTURAL_TESTS`）：枚举 `appRouter` 的全部 procedure（登记时 74 条，随后续批次增减），
      要求每条都出现在
      「import 了该 router 文件闭包」的测试里的调用形态 —— 「文件在、某几条口照样零执行者」
      是这一族最后的漏洞，所以粒度必须是 procedure 而不是 router。三条配套 sanity：
      扫描面本身非空（空输入不许绿）、命名空间都得在 `root.ts` 登记、判据自身用合成的
      `ghost.*` 反证四种形态（没测试 / 只 import 不调用 / 调用但没 import / 齐备）。
      本批顺带填的两个真空（除那 3 个 router 外全表仅有的两条零执行者口，功能是真的、
      缺的是判据）：`workflow.detailFull` / `workflow.subgraph` 共 5 条用例，钉
      「他人的 id 与不存在的 id **逐字**同形」「`bust` / `uid` / `hostId` 三个入参真的
      转到了 lib」。反向验证逐条做过：去掉 `findByIdForUserSelect` 的 userId 条件 →
      两条归属用例红；`bust` 写成 `{}` → bust 用例红；`hostId` 写死 `""` → 子图坐标用例红。
      证据：`src/server/api/root.ts`、`tests/trpc-surface-executors.test.ts`、
      `src/server/api/routers/workflow.test.ts`、`vitest.config.ts`（`workflow-detail.ts` 首次登记门槛）。
      **本批复算出来、交给下一条（E3′）处置的存量**：**13 条 procedure 有执行者、
      零消费方** —— `llm.complete`、`material.list` / `material.save` / `material.delete`、
      `project.get` / `project.patch`、`skill.create`、`train.detail`（另有本批删掉的 4 条）。
      口径是「客户端源码里搜不到 `api|trpc|vanillaApi|sender.<ns>.<proc>` 的字面调用」，
      复算方法：`appRouter._def.procedures` 全枚举 + 沿 import 闭包比对 `src/` 非服务端源码。
- [x] **E3′ 零消费的 tRPC 口：收成「每条口都要有消费方」的硬闸（本批修复 + 判据）**：
      上一批复算出 13 条有执行者、零消费方的口。逐条问过「这口还有谁要」之后分三类处置：
      · **与 REST 面重复的两扇门收口到有人走的那一侧**（§12.12 / §12.14）：删掉
      `src/server/api/routers/material.ts`（`material.list` / `save` / `delete` 三条）——
      素材库面板自始至终走 REST 的 `/api/materials`（`src/lib/media/materials-client.ts`），
      归属判据在 `src/lib/media/materials.ts` 一处。**「判据一条不减」这句先被实测驳回了**：
      门删掉之后 `materials.ts` 的分支覆盖从 80 掉到 **78.43**（`check:all` 当场红）——
      那些清洗与包含分支（129 字符的 scope、`..`、`a<b>.png`、201 字符的文件名、隐藏文件、
      子目录、单条 stat 失败）此前只被那扇门的用例**顺带**走过，而活着的 REST 门送进来的全是
      合法入参，这些形状一个都进不来。补法不是把死门找回来，而是**给判据层自己一份用例**
      （`src/lib/media/materials.test.ts`，按判据本身组织）+ REST 补一条「素材库根读不出来时
      按『没有别的 scope』答」，分支回到 **100** 并按实测把门槛抬上去（95/90/85/80 → 100/95/98/100）。
      三条变异核过：去掉 scope 的长度上限 → 恰好那条拒绝用例红；把 `folderDir` 的包含断言摘掉 →
      恰好 `..` 那条红；去掉隐藏文件的跳过 → 恰好排序那组红（其余 36 条全绿）。
      删掉 `llm.complete` —— `/api/llm` 是活的 LLM 门
      （还多带流式与 tools），它身上的 `provider` / `taskType` 枚举闸改由
      `llm.configSave` 的用例判住（补了一条 `temperatureByTask` 非法键 → 400 且不落库）。
      · **确实要留的四条登记在案并写明「谁将来接它」**：`project.get` / `project.patch` /
      `skill.create` / `train.detail`。它们不是「判据缺失」而是「功能未接」——归属与形状闸
      都有用例，红得起来。
      · 判据升成硬闸：`tests/trpc-surface-executors.test.ts` 加了**第二个维度**（消费方），
      与执行者维度共用一份挂载面（`scanSurface()`）。要点三条：
      ① 消费面 = `src/**` 的非测试代码且**先剥注释** —— 只有测试在调 = 零消费方，
      这正是 `material.*` 的形状（18 条归属用例全绿、界面一个字都没引用）；
      ② 点名形态认三种（`api.ns.proc`、`api.ns["proc"]`、`RouterInputs["ns"]["proc"]`），
      定义这条口的文件闭包不算它自己的消费方；
      ③ 登记表 `ZERO_CONSUMER` **双向不陈旧** —— 口没了登记还在 = 红，消费方接上了登记
      还在 = 红，登记条目长度进棘轮（`MAX_ZERO_CONSUMER`，只许降）。
      反向验证逐条做过：摘掉 `train.detail` 的登记 → 主断言报 `['project.get','train.detail']`；
      把登记键改成 `project.gone` → 陈旧断言报「已经不存在，登记该删掉」。
      顺带一条**实测**：判据装机时暴露出「客户端地址没有落点」这一族（3 条真请求打向不存在的
      handler，实测全 404；另有 1 条只是 URL 形状的缓存键），另立 E3‴ 处置（同批已关闭）。
      证据：`src/server/api/root.ts`（「登记即欠两样东西」）、
      `tests/trpc-surface-executors.test.ts`、`src/lib/workshop/generation-client.ts`
      （`fetchWorkshopStyles`）+ `src/lib/workshop/generation-client.styles.test.ts`、
      `vitest.config.ts`（素材那组从三条减成两条）。
      **登记面上调（ISSUE #5215）**：系列跨集资产的 8 条 procedure 先落服务层，
      「跨集资产」面板尚未接；按 E3′「写明谁将来接它」逐条登记，`MAX_ZERO_CONSUMER`
      从 3 上调到 10。这是**明确记账的欠账**（每条都写了接哪个面板时删登记），不是放宽判据：
      判据本身（每条口要有消费方、登记表双向不陈旧）一字未动。面板接上后按条撤登记并把上限降回去。
      **登记面上调（FR-TM-04）**：操作审计与改动变更单的 5 条服务端口（`audit.list`、
      `changeRequest.list` / `requestContent` / `approve` / `reject`）先落服务层，审计 / 审批
      面板与界面提案入口尚未接；按 E3′「写明谁将来接它」逐条登记，`MAX_ZERO_CONSUMER`
      从 10 上调到 15。仍是明确记账的欠账，判据本身未动；面板接上后逐条撤登记并把上限降回。
      **登记面上调（FR-TM-05）**：分享链接的 3 条服务端口（`share.create` / `list` / `revoke`）
      先落服务层，界面尚无「生成分享链接 / 分享管理」入口；按 E3′「写明谁将来接它」逐条登记，
      `MAX_ZERO_CONSUMER` 从 15 上调到 18。公开访问面 `/share/<token>` 与
      `/api/share/<token>/{preview,download}` 已由 `tests/share-links.test.ts` 端到端覆盖。
- [x] **E3‴ 客户端写的 REST 地址有 3 条真请求没有落点（实测 404，界面按空态吞掉），另有 1 条 URL 形状的假地址（本批修复 + 判据）**：
      复现口径是**实测**而不是读代码：起本机服务逐条 curl ——
      `GET /api/skills`、`GET /api/images?filename=…`、`GET /api/file/x.png` **全部 404**，
      同一条链上 `GET /api/trpc/project.list` → 200。三个 handler 在基线迁移那次提交里
      就没带过来（`git log --diff-filter=D -- src/app/api/<名>/**` 逐条可查），调用点却留着。
      失败形态不是报错而是**常年空态**：404 → 调用点一句 `catch {}` / `MediaThumbnail` 的空 `src`
      就把它咽下去（「选完图看不到图」那条实测反馈有一半是这个原因，不只是形状解析）。
      四条的处置（各归各位，没有一条靠加兜底）：
      · `/api/skills` → 改吃 `skill.list`（`fetchWorkshopStyles`，与成片工作室同一扇门，
      内置技能种子因此只有一份）；
      · `/api/images` → **补上那个根本不在的 handler**（`src/app/api/images/route.ts`）：
      本机代理 ComfyUI 的 `/api/view`，复用现成的 `getView()` 与 `contentTypeForPath()`，
      判据顺序 = 会话 → 文件名形状 → 类别枚举 → 上游状态；失败**分三相**
      （上游 404 → 404 / 上游别的码 → 502 / 连不上 → 503 + `hint=comfyui-unreachable`），
      响应头必须 `private` 且不许 `immutable`（口径同 A13：响应取决于「你是谁」，
      而 ComfyUI 的 `input` 目录会被同名上传覆盖）。
      为了让这三相可判，`getView()` 的失败从 `Error("getView failed: 404")` 改成
      带 `status` 的 `ComfyViewError`（消息原样保留，`executor-finalize` 那类只判
      「拿不到就抛」的调用方零感知）—— 否则调用方只能**读消息**来分相，消息一改判决就错。
      实测（`next dev` 起服务、ComfyUI 未运行）：`/api/images?filename=nope.png&type=input`
      → **503** 且体里带着 `hint`（本批之前是 404 从 Next 发出，两种 404 在状态码上分不出来）；
      缺 `filename` → 400；`filename=../../x.png` → 400；`/api/trpc/project.list` → 200。
      · `/api/file/<name>`（训练素材缩略图）→ **不补第二扇门**：它是同一件事的另一条地址，
      改吃 `comfyImageUrl({ filename })`，于是「ComfyUI 媒体地址」的形状仍然只在
      `media-url.ts` 一处（那本来就是它收口的理由）。
      · `use-workflow-detail-loader.ts` 的 `` `/api/workflows/${id}[/subgraph]` `` → 它**不发请求**
      （真实请求走 `vanillaApi.workflow.detailFull` / `subgraph`），只是拿这个形状当
      sessionStorage 的键；键改成请求身份三元组，`CACHE_KEY_PREFIX` 的 `R7` 升一档
      （`purgeStaleCache` 会洗掉旧命名空间，TTL 本来 30s，代价是一次缓存未命中）。
      判据：`tests/rest-endpoint-targets.test.ts`（进 `FIXED_STRUCTURAL_TESTS`）——
      扫 `src/**` 非测试代码里以引号紧接 `/api/` 开头的每个字面量，必须命中
      `src/app/**` 目录形状推出的某个 route handler；段数要对齐（少一段就是 404），
      `[x]` 吃一段、`[...x]` 吃剩余全部（也吃零段），`${…}` 当通配段；
      `` `${base}/api/prompt` `` 这种前面是 `}` 的外部服务地址不进扫描面。
      两类**长得像地址但不是地址**的必须显式登记（`NON_REQUEST_ADDRESS`，双向不陈旧：
      字面量没了还留着 = 红，登记的路径其实有 handler = 红）：`/api/trpc` 是 RPC 通道基址
      （真实请求一律 `/api/trpc/<ns.proc>`，实测那条 200、基址本身没人拿），
      `/api/ws` 是 ComfyUI 自己的 WS 路径（拼在 `ws://<comfy host>` 上）。
      **判据装机时自己先错过一次**：它抄了别处的 `collectTs`，那份递归跳过名为 `generated`
      的目录（产物根在仓库根时是对的），于是 `src/app/api/generated/[...path]` 整个从路由表里
      消失，`/api/generated/…` 被判成没有落点。假红暴露的正是「同一份扫描工具在不同目录
      语义不同」——现在注释写在函数上，跳只剩 `node_modules` 与 `.next`。
      反向验证：往 `media-url.ts` 塞一条 `/api/nope-endpoint/x` → 恰好主断言红并点名文件；
      把登记键换成 `/api/gone-already-fixed` → 主断言与陈旧断言各红一条。
      证据：`src/app/api/images/route.ts` + `route.test.ts`（11 条，四项门槛满档）、
      `src/lib/comfyui/client.ts`（`ComfyViewError`）+ `client.test.ts`（`getView` 三支）、
      `src/lib/media/media-url.ts`、
      `src/components/studio/workflow-editor/hooks/use-workflow-detail-loader.ts`、
      `git show ab12a551^:src/app/api/images/route.ts`。
- [~] **E3″ 端到端：81 条用例（`@critical` 覆盖 73 条）现在每日有一格真跑全档，欠的是真登录态**（E3 的 router 维度已收口；原记「3 spec / 31 用例」与「80 条 / 29 条 critical」两档体量都过时了）：
  现状以 Playwright 自己的枚举为准（`pnpm exec playwright test --list` →
  **81 tests in 21 files**；加 `--grep=@critical` → **73 tests in 19 files**，比"标了 `@critical`
  的用例数"多，因为标记也挂在 `describe` 上、会带进整组子用例）：`e2e/*.spec.ts` 21 份
  （像素那 5 份已随整档删除）。**执行者这一格不再是空的**：平台侧 `.cnb.yml` 的每日清单里
  有 `每日全量E2E`，它跑的是**不带 `--grep` 的** `node scripts/e2e/e2e-run.mjs` ⇒ 81 条全档，
  且 `每日生产构建` / `每日浏览器安装` 必须排在它之前（两道前提各有顺序判据）。
  2026-10-21 那次每日跑实测到 `1 failed / 80 passed`、本格 100.0s（红在一条主题 token 断言，
  三次 retry 同形（读数记在 `docs/audits/2026-10-21-timing-baseline-refs-volume.md`）；
  这一格此前**零执行记录**，是它前面的构建格一直红着把它挡住了）。
  本地那一档仍然只有人敲的 `pnpm test:e2e`，pre-commit 只有一步读文本的
  `freshness-gate.mjs`、不起 Playwright —— 这是刻意的分工（`scripts/ci/ci-load.mjs` 那条「并发下的墙钟读数不可信」
  同样适用于端到端）。
  **本批把「每日自证」那一档的豁免通道修紧了**（`skippedReason` / `dirtyReason` 此前
  从不比日期，一条理由替未来每一天作证 —— 本机那条 2026-10-08 的豁免让这一档天天报绿而
  81 条一次没跑；口径与取舍见 §11.8），但那只解决「账面不许冒充」：
  **剩下的一格是内容决定，不是机械活**：
  ① 登录态 —— 现在**没有任何一条走完「登录 → 建项目 → 出图」的旅程**：
  `critical-flows.spec.ts` 明写「不假装认证成功」，登录后视图全靠 `stubBackend` /
  `stubTrpc` 与直接种 `localStorage`，没有 `storageState`、没有 setup project。
  所以「壳起不来 / 会话过期 / 中间件改写」这类**只在真实 HTTP 栈上成立**的缺陷
  依然没有执行者（A13 的产物口就是靠手工实测才发现的，见那条）。
  另有一格是**判据时机错位**（已修）：`dirtySinceToday` 原先只问 `git log`，而
  `pre-commit` 跑在提交之前 —— 一笔改了 `tests/` 的提交被判「今天没动过 `full` 这一档」
  而放行，落地之后下一个提交才红，「改了就当天跑」执行成了「**改了由别人补跑**」。
  取证面现在是「今天的提交 ∪ `git diff --cached`」，合成规则抽成纯函数 `combineEvidence`
  （四种组合各有用例；`git` 问不出来时不新增结论）。口径见 §11.8。
- [~] **E4 msw 与 zod↔API 契约测试：契约那一半有了六格，msw 那一半是分工问题不是缺陷**（2026-10-22 复量）：
  原记「msw 仅 7 文件使用」—— 这个数按今天的任一口径都不符，而**不同口径本来就给不同数**
  （算「文件里出现过 msw 的 API」与算「直接 `import` msw 包」差一倍；复算分别是
  `grep -rlE "from \"msw|from 'msw|setupServer" --include="*.ts" --include="*.tsx" src tests | wc -l`
  与去掉 `setupServer` 那一项）。所以份数不抄进正文，只留这两条。
  **并且「用得少」不是缺陷**：msw 与「替掉传输层」答的是两问 —— 前者测「客户端管线能把帧
  装配成什么」，后者测「服务端真实发出的列集与前端镜像声明的列集是不是同一份」。
  这条口径已写进 §11.3；同批把那里残留的 msw **v2 选项名**改掉（装的这份是 3.x，
  键叫 `onUnhandledFrame`，`onUnhandledRequest` 已不在它的类型里 —— 照旧名写直接判类型红）。
  · **已闭**：契约判据三格。第一格 `tests/task-list-wire-contract.test.ts`（`task.list` 的
  `videoPath`，症状是「下载按钮一次没出现过」）；第二格
  `tests/task-detail-images-wire-contract.test.ts`（`task.detail` 的 `images`）。
  第二格的原状是 `src/lib/media/task-images-client.ts` 里一处 `as unknown as` 加一个手写
  `type`：类型擦除之后**运行时没人知道客户端读了哪几列**，列被改名时的表现是相册永远空，
  而 tsc / oxlint（零警告）/ 那份只 mock 传输层返回固定对象的单测 / 覆盖率门槛全绿 —— 与第一格同形。
  动手时把那份手写镜像换成 zod（这类判据需要一份**运行时可读**的形状），并抽出
  `tests/helpers/wire-contract.ts`（JSON 传输 + `missingFromWire`）给两份共用 ——
  第二份动手时照抄那四行就是 §12.12 意义上的孪生实现。变异两刀各打在一半上：
  镜像多声明一列 → 正向那条红并点名线上缺的是哪列；镜像退化成逐字复制线上列 →
  反向那条红（「镜像是收窄」不是装饰，少了这条正向能被一份「全抄」的实现无痛满足）。
  第三格 `tests/comfy-state-envelope-contract.test.ts`（`/api/comfy/state` 那条长轮询的
  **信封**）：这一格的形状与前两格不同 —— 不是「少一份运行时可读的镜像」，而是
  **两边各自造了自己的帧**：客户端那份用例回答 `fetch` 的是它手写的 `change()` 夹具，
  路由那份用 `toMatchObject({seq, kind})` 只点它关心的两列，两份都不引用对方的产物。
  于是任何一侧改名或少发一列，`"use client"` 那份手写收窄就把每一帧判成坏帧丢掉
  （`pollOnce` 把 `null` 当成「这一轮没有变化」），表现是「状态再也不即时更新」——
  而这条通道存在的理由正是替掉那一拍 5s 轮询。判据不造新夹具帧：把**真路由**的回答
  接进**真客户端**，用 `toEqual` 判整枚信封（这一条同时挡「少一列」与「多要求一列」
  两个方向，而逐列断言正是 `toMatchObject` 漏掉那一维的原因），反向那一格要求漂移时
  **一帧都不交**、而不是交出一个 `detail: undefined` 的半成品。变异两刀打在不同的半边：
  消费侧不再要求 `detail` 是字符串 → **只有**反向那一格红（红话里带着那个半成品对象），
  两边原有用例全绿 —— 客户端那 9 条喂的是自己手写的帧，线上少了什么它无从知道；
  路由少发 `detail` → 本格三红，另加路由自己那条「200 + 那次变化的载荷」红
  （`route.test.ts` 4 条里红 1 条，它那条断的是全形状）。
  ⇒ 缺的从来不是「路由侧有没有读数」，而是**把两边接起来**那一格。
  · **还留着**：其余具名导出的 schema 没有契约判据（复算
  `grep -rnoE "^export const [A-Za-z0-9_]+ = z\." --include="*.ts" src | grep -v "\.test\."`）。
  剩下的候选已按危害逐份定过性并立案：**ISSUE #2171**（`Character` / `Shot`
  与 MCP 入参 schema 是两份互不引用的声明；`workflow-param-map` 的读边界与
  写边界少一条「同读数」判据；`Subgraph*` 那两份**不适用** —— 它们自己就是那一侧的
  运行时判据，对端是 ComfyUI 导出的 JSON，不是仓内另一份声明）。
  **本轮收掉第二档（#2171）**：第七格 =
  `tests/workflow-param-map-wire-contract.test.ts` —— `workflowParamMapInputSchema`（写边界）
  与 `parseWorkflowParamMap`（读边界）此前**各有各的单测、谁都不判对方**，所以「一枚作者
  画好的合法条目，过完两侧字段是否还是那一套」没有执行者。形状照第五格（#2160）：
  同读数那一半 + **该不同的那一半**（库里存着一行脏值 → 写侧原样透传、读侧整列折 `null`）
  各钉一格 —— 两侧并成一份的话，那两行里必有一行站不住。
  **第一档当场量过改动面，本轮不做**（另立 **ISSUE #2499**，P2 —— 按 §13.10.9
  「一条诉求一张单」在关 #2171 之前拆出，不随那张单一起关掉）：把 `Character` /
  `CharacterPortrait` / `Shot`
  三份接口换成 `z.output<typeof …>` 之后 `tsc` 报 **25 处错、散在 17 份文件**
  （`TS2322` 13 / `TS2741` 7 / `TS2739` 3 / `TS2345` 2），而**根因不是字段清单不一致**，
  是两侧对「谁可选」的编码不同：`characterInputSchema` 的外层 `.transform` 无条件写
  `portraits: character.portraits?.map(…)` ⇒ 派生出来的那一侧把它读成「必带这个键
  （值可为 `undefined`）」，而接口写的是 `portraits?:`；`TS2322` 那 13 处的原文全是
  「某字段一边走 `?`、另一边必填」这一形（例：`Property 'motion' is optional in type …`）。
  所以那一刀的正确顺序是**先对齐 schema 侧的可选性**（把 `createdAt` 的默认值下沉进
  `characterPortraitInputSchema`、外层 transform 改条件展开），再换派生 ——
  直接换派生等于用 17 份文件的签名变更，去换一条本来就该改的默认值语义。
  同族还有一格不在 schema 面上：**ISSUE #2173** —— 这一族测试的 mock 边界样板
  已在五份文件里各写一遍，而孪生判据的扫描根只有 `src`，`tests/**` 里的重复永远不红。
  · **`normalizeExtraModels` 那一类手写逐字段判型收了（第六格）**。立案时说它是
  「与入参 schema 两边各读各的」，动手时查实的形状更具体：**同一份归一在同一个文件里写了两遍** ——
  `normalizeExtraModels`（读：DB / 载荷里那一列）与 `splitExtraModels`（写：设置页保存时
  拆成本地候选 / 远端条目那两堆）各自的循环里都是那四步（名字 trim 后无名即丢、
  接口空白折 `null`、密钥走 `normalizeEntryApiKey` 的三态、用途过白名单），
  只差「按名字去重」那一条。加一列时改一处漏一处，而两处的失效形态还不一样
  （读出来少一列 vs 保存时静默不落），所以谁都不会红。
  现在那一处只有一个实现（`normalizeExtraModelItem`），两个出口各自只保留自己**多出来**的规则。
  **刻意没有并成一份 schema**，这一条要说清理由：入参判据与读边界是两个角色 ——
  前者判「这条请求能不能收下」（词表外的用途当场拒，那是客户端拼错了），
  后者判「库里那一行读出来是什么」（词表外的用途落 `null`、整条留着 —— 历史上写坏一列
  不该让一个模型从列表里消失）。把它们并成一份会把「拒」变成「静默降级」，或把「留着」变成
  「保存不了」，两个方向都比现状坏。
  于是新配的判据不判「是不是同一份代码」，判**同读数**：
  `tests/remote-model-entry-wire-contract.test.ts` 里
  「读边界与入参判据对同一枚合法条目给同样的字段」逐条把合法条目过 schema、再过两个出口，
  三者必须 `toEqual`；另有一条「认不出的用途：入参拒收、读边界落 `null` 并留住整条」把
  那条**该不同的**分界钉住。变异两刀各打一支：给 schema 加一列而读边界不认识它 →
  同读数那条红（`expected …(3) to deeply equal …(4)`），只改写入分派那一支 →
  同一条红而 router 那三格照绿。
  · **远端模型的键名分叉与两份 `kind` 枚举已配上判据（第五格）**。立案时写的是
  「两侧各写一份枚举」，动手时数出来的是**五份**同词表：路由入参那条行内
  `z.enum(["chat","image","video"])`、工坊下拉里那条 `["chat","image","video"].includes(...)`
  （它同时是 `normalizeExtraModels` 内层那段的重抄）、`UsageTestKind` 那一份、
  `usage-field-editor` 的状态类型、以及 lib 里那份 `REMOTE_MODEL_KINDS`。
  前两份是**这条通路上的**，本批收掉：路由入参改吃 `~/lib/llm/remote-model-schema`
  导出的 `remoteModelEntrySchema`（`kind` 用 `z.enum(REMOTE_MODEL_KINDS)`），
  工坊那处内联白名单改吃常量。后三份**刻意没动** —— 「实际使用测试能调哪几种用途」
  与「一条远端模型可以标成哪几种用途」在今天的口径里是两个概念，
  合并它们要先把概念对上，不是消重；这三份的账立在 **ISSUE #2170**（含三种口径的代价）。
  键名那一半：`model`（弹窗草稿）↔ `name`（条目 / 库里那一列）的连接过去在
  `submitDialog()` 里**写了两遍**（新增与编辑各一遍），而 `ModelDialogForm` 又是一份
  与字段级 schema 同形、互不引用的 interface，controller 那侧还第三次抄了条目的参数形状。
  现在桥只有一座（`remoteModelEntryFromDraft`，`RemoteModelDraftEntry` 是它唯一的输出形状，
  弹窗状态与 controller 签名都从它派生），新增与编辑在「空白接口」上本来就同形
  （写入侧都折成「跟随已保存的全局配置」），过去一边 `undefined` 一边 `null` 只是写法不同。
  判据 `tests/remote-model-entry-wire-contract.test.ts`（5 条）走的是**真端到端**：
  未判过的表单状态 → 真桥 → 真 `llmRouter.configSave` → 真仓储落库 → 真
  `getConfigForClient` 脱敏回读，逐字段比。四格分别是：① 那一枚条目原样回读得到
  （含三个收空 —— 桥收到的就是没判过的状态，所以收空是它的责任）；
  ② `REMOTE_MODEL_KINDS` 里**每一个**用途都存得进去 —— 这就是「两份枚举」的语义判据，
  比 grep 那条字面量强：抄的那一份换任何写法都能骗过 grep，骗不过一次真调用；
  ③ 键名漂移那一形（写 `model`、不写 `name`）被拒**且库里零行**；
  ④ `hasApiKey` 是只读视图字段，带着它回写不会凭空长出密钥。
  变异两刀打在不同的半边：桥不再收 `model` 两侧的空 → 只有 ① 红
  （`expected ' gpt-x ' to be 'gpt-x'`）；把服务端那一份词表抄窄成 `chat|image` →
  ② 红并带着 zod 那句 `Invalid option`，而 ①③④ 照绿。
  · **`generate.generate` 的入参通路已配上了（第四格）**。先订正一格我自己写错的判断
  （立案时把「`RouterInputs` 派生」当成了手写镜像）：`RouterInputs["generate"]["generate"]`
  那几处是**从 schema 反向派生的类型**，字段改名会当场编译红，所以它不是漂移面。
  真正的洞在三条 cast 上（动手时数出来的是三条，不是立案时说的两条）：
  `canvas-api.startGenerate(payload: Record<string, unknown>)` 传输前那句 `as`、
  `use-generate.ts` 重试通路把**任务行 `params` 列里存的旧载荷**原样送回同一个 cast、
  以及 `video-queue-client.submitGeneration` 把调用方给的 `params` 摊开之后 `as` 一次。
  前两条的修法是**把判据搬到客户端读得到的地方**：入参 schema（原 `GenerateSchema`，
  现 `generateInputSchema`）从 `src/server/api/routers/generate.ts` 搬进
  `src/lib/workflow/workflow-generate-input.ts`
  （与 `workflow-io-types.ts` 同一手法 —— 形状住 lib，服务端只是 `.input()` 它的消费方之一），
  画布那段构造从 `runGenerate` 抽成纯函数 `buildCanvasGeneratePayload`（返回类型就是
  `GenerateInput`，`startGenerate` 不再吃 `Record<string, unknown>` —— cast 存在的条件被拆掉），
  重试走 `parseStoredGenerateInput`：同一个 schema，拒了就不发这次请求，
  并把「缺哪一列、下一步做什么」拼成一句中文交给错误面板。
  判据 `tests/generate-input-wire-contract.test.ts`（5 条）不造夹具载荷 —— 它把
  **画布真构造出的那一份**接进**真 router**：① 收得下、且逐键等于落进 `params` 列的那一份
  （含 `control_after_generate` 那条并数组的派生，与 random→randomize 的换算）；
  ② 缺必填 `workflow` 时 router 与客户端预检**同拒**（拒的信号来自 schema，
  不是来自画布那句界面 guard）；③ 从库里翻出来的载荷再过一次判据**仍然建得出任务**
  （重试的幂等前提：写进去的是转换之后的形状）；④ 旧形状（`workflowInputs` 写成对象）
  被拒时给的是**点名哪一列、并带着出路的一句中文**（内层仍嵌着 zod 那句英文原文，
  没有冒充「全部本地化」——判据断的是那三样都在）；⑤ 三层 `paramMap`（`source.mode:<模式>`）在这一列上
  仍是那份权威形状，没被 generate 这边又收窄一次。变异两刀打在不同的半边：
  构造里漏掉 `referenceImages` 那一步 → **只有**①红（红话是「那一列 undefined」）；
  把预检改成「不判、原样发」→ ②④红而①绿 —— 少了第二刀，①会被一份「客户端压根不判」
  的实现无痛满足。
  **第三条 cast 也收了（第三刀）**。它此前撞在一份有主的既有契约上 ——
  `tests/task-list-wire-contract.test.ts` 显式判「`params` 缺省时照样把只有 `prompt`
  的入参发出去」与「服务端拒绝时把拒绝原样交回调用方」；口径经业主点头改掉那份判据之后，
  `submitGeneration` 现在先过同一个 `generateInputSchema`（`parseGenerateInput`，
  函数从 `parseStoredGenerateInput` 改名 —— 它现在有两个生产者，名字不能只说重试那一半），
  不合格就**不发**，红话点名那一列。顺带把视图那层的失败通道接上：草稿整批失败时
  出口带的是**第一条真实原因**，不再是万金油一句「请检查参数或 ComfyUI 连接」——
  这一条有判据（`src/components/studio/film/VideoQueueModal.test.tsx`），打它一刀的读数是
  `Unable to find an element with the text: /缺少要执行的工作流/`。
  · **照出另一格，且这一格不归我定**：`VideoQueueModal` 的草稿页签**没有工作流来源** ——
  全仓唯一的挂载点（`src/app/workspace/page.tsx`）不传 `draftItems`，而页签内手动加的那一行
  只有 `prompt`，`params` 恒为 `undefined`。也就是说这条提交通路**从来没有**产得出合法入参：
  过去每条都在服务端撞墙、再被「逐条提交、跳过失败项」吞掉，所以没人看见。
  现在它当场就说不成立，但**要真能用还得给草稿一个工作流选择器**（或把这一格显式关掉）
  —— 那是产品决定，不在契约这一格里替他定；已立案 **ISSUE #2169**（带两条出路的代价与复算入口）。
- [x] **E5 棘轮的 `--update` 拒涨此前只有散文，现在有了横切行为判据（两格 PENDING 也已处置完）**：
      原记「棘轮 `--update` 无制衡，证据 `AGENTS.md:94,97`」——那句证据早就过时了：
      24 个「带 `--update` 且把一份基线写回去」的脚本里，17 个**确实写了**拒涨那一支。
      装机时 `grep` 那句文案会给出**相反的结论**：下面七家都能被命中
      （「只许降不许升」就写在它们的 `note` 或文件头注释里），而**行为上是漏的** ——
      三种失效写法（七家分属这三类）：
      · **`UPDATE` 分支无条件落盘**：`check-dead-exports.cjs`、`check-circular-deps.cjs`、
      `check-comment-language.cjs` —— 只在「不带 `--update` 的下一次跑」才报新增；
      **同一种写法又现两次**：`tw4-canonical-report.mjs` / `tw4-spacing-canonical.mjs`
      （按 `f03e01d5` 那批落地）。这两家比前三家更糟 —— 它们是**按需跑**（起 Tailwind 引擎、
      不进钩子），所以连「下一次跑会红」这半个兜底都没有：判棘轮的是 `--check`，而没有任何东西
      天天敲它，`--update` 却随时能把 0 基线改成任意数。它们的自测
      `tests/tw4-canonical-ratchet.test.ts` 只 `toContain("--update")`（判「旗标在场」，
      不是「旗标拒涨」），文件头还写着「真跑红/绿的现场已由 `tests/gate-executors.test.ts`
      那族覆盖」—— **那句是假的**，那一族没跑过这两家的任何涨红场景（已改成指向本判据）；
      · **拒涨那一支是死代码**：`check-theme-colors.cjs` 的 `prev` 带着 `!UPDATE` 三元式，
      在 `--update` 这条路上**恒为 null**，而它又用 `if (prev && …)` 判「基线在不在」；
      · **基线清到 0 之后短路**（最阴的一种）：`if (before && after > before)` 里 `before` 是基线**总数**，
      而 `check-theme-colors.cjs` / `check-overlay-z.cjs` 今天的基线正是 **0 处**（治理做完的那个状态），
      条件整个短路 —— **棘轮在最不该松的时候松着**。同一形状在 `check-ui-logic-separation.cjs`
      里已修过一轮（它的 `diffAgainstBaseline` 注释就是这条口径的出处），这次是第三、第四次重现。
      后果都一样：**新增一处违规后跑一次 `--update` 就把它收进基线**。
      同族先例：`check-comment-language.cjs` 自称在钩子里跑、实际一个执行者都没有（§11.14 记过）。
      **已收口的方式**（不是逐家加用例，那只能覆盖「已经想到要加的那几家」）：
      `tests/ratchet-update-guards.test.ts` 一条横切判据，每家两格六步 —— 建沙箱后
      ① `--update` 必须成功且基线出现（夹具不空转）；② 基线=现状时不带 `--update` 必须**绿**
      （否则第 ④ 步的非零可能只是脚本自己跑挂了，退出码同形，台账 E10 / E11 那一族）；
      ③ 再加一条违规必须**红**（判据真的在计数，不是恒放行）；④ 此时 `--update` 必须非零
      **且基线逐字节不变**；⑤ **基线已经清到 0 时也不许被放宽**（专门抓第三种：前四步全绿它仍在）；
      ⑥ **第 ④ 步那句拒涨的话本身**要给出可执行的下一步（先改再 `--update` / 明说不要用
      `--update` / 改成人的手工登记）—— 退出码判对、话术把人指向一条自己会拒绝他的命令，
      同样是在教人绕开判据；`check-tsc-diagnostic-executors.cjs` 就是这样落地的（已修）。
      这一维落地前先量过存量：15 家 / 16 处提到 `--update` 的上涨红话逐处读过，
      **今天全部已是自洽写法**，所以它是一格 0 误报的预防闸；变异一刀（把 `check-theme-colors`
      那句「先 token 化，不要用 --update 掩盖」换成「请处理上述新增项」）→ 只有那一家那一格红。
      **2026-10-21 把这一维的判决面补齐了**（今天的复算口径：提到 `--update` 的判据脚本
      `grep -l -- "--update" scripts/check-*.cjs | wc -l` = 26 份，其中在 argv 读取处真出现这个
      旗标的只有 7 份，其余的提及都在注释或「本判据不给 `--update`」那句红话里；
      而「带写入通道」的那个集合始终由 `discoveredBaselines()` 现算，不另抄一份）：
      `COVERED_LOCALLY` 那四家的归类语句写的是「本地用例覆盖了拒涨」，实测那四份钉的都是
      **退出码 + 句子里的一个短语**（`toContain("拒绝把基线往上涨")` 那一形），
      「出路是不是死路」这半边**只有 ⑥ 判过，而 ⑥ 只跑 `RATCHETS`** —— 于是「表里点名了 =
      判过了」是一句没有执行者的声明（§11.2.1 那一族的登记形态）。收法不是四家各写一遍正则：
      判据抽成 `tests/helpers/ratchet-refusal.ts` 一份实现（第四种形状「例外流程另给一个显式
      认账旗标」是为 `--allow-increase` 那一形收的，分支带 `--(?!update)` 所以不认把人推回
      `--update` 的话），四家本地用例各调一次，另加两条判据 —— 一条钉「被 `COVERED_LOCALLY`
      点名的那份文件里真有这句调用」，一条把当年那句死路话（「再跑 `… --update`」）钉成
      **否定式**期望，这样这一维以后每次扩形状都不可能顺手把原始现场放过去。
      判据抽成 `tests/helpers/ratchet-refusal.ts` 一份实现（第四种形状「例外流程另给一个显式
      认账旗标」是为 `--allow-increase` 那一形收的，分支带 `--(?!update)` 所以不认把人推回
      `--update` 的话），四家本地用例各调一次，另加两条判据 —— 一条钉「被 `COVERED_LOCALLY`
      点名的那份文件里真有这句调用」，一条把当年那句死路话（「再跑 `… --update`」）钉成
      **否定式**期望，这样这一维以后每次扩形状都不可能顺手把原始现场放过去。
      脚本与基线的对应关系由 `discoveredBaselines()` 从真仓库**现算**，不抄第二份清单；
      归因两条都是装机撞出来的：**认「真把那份 `.json` 写回去」而不是「脚本里出现过这个基线名」**
      （`check-tsc-diagnostic-executors.cjs` 只**读**姊妹索引 `.declaration-readers.json` 做同源核对，
      按「出现过」算就会报一个不存在的 `--update` 出口 —— 会误报的判据活不过一次评审 §11.18.4）、
      **根变量不钉死 `__dirname`**（tw4 与 `check-dependency-audit` 写的是 `path.join(ROOT, "scripts", …)`
      / `path.join(HERE, …)`，钉死一种拼法就等于把覆盖面绑在写法上）。
      五张归类表（本判据自跑 / 本地已有用例点名 / 待配 / 棘轮车道已空置 / 非计数棘轮带理由）+ 一份翻闸台账 `HARD_GATE_FLIPS` + 一个 **有上限的 PENDING** 兜住「新增一个带 `--update` 的判据却不归类」= 红；
      完整性判**双向**（`found ⊆ 表` 且 `表 ⊆ found`）—— 只做正向时「某家换了落盘形状、从现算
      清单里掉了」是静默的：少掉那行不必归类，它的沙箱用例照样绿，拒涨就此退出判决面。
      装机时 13 家进了表（随 ISSUE #1811 逐条翻硬闸，**现读数由 `discoveredBaselines()`
      每次现算**，别在这里写死），五刀变异各红各的：摘掉 `check-non-null-assertions`（本次没改的一家）的拒涨分支
      → 只有它那一格红；把 `check-theme-colors` 的判断退回 `before &&` → **只有第 ⑤ 格红、第 ④ 格照绿**
      （证明 ⑤ 不是重复劳动）；把 tw4 两家的拒涨分支分别短路 → **各只红自己那两格**（两家互不顶替）；
      临时新增一个未归类的脚本 → 只有正向完整性那一格红；把某一家的写入改成
      `writeFileSync([BASELINE][0], …)` → 只有「表 ⊆ found」那一格红。
      口径与五步表写进规范 §11.25，这条判据进 C 组固定清单（它读的是脚本行为，import 图追不到；
      且新增时才有意义）。实测成本 32 格约 60s，其中 `tw4-canonical-report` 每次跑要重新起
      design system（4.8–5.6s/次），所以那一行按实测登记 120s 预算（口径同 §11.13）。
      余下两格当时记在 **PENDING**（`.file-size-baseline.json` 与
      `.ui-primitives-baseline.json`），本轮都已处置：前者进了 `RATCHETS`（把 R1–R12 的
      输入喂绿），**随后在 ISSUE #1811 的 R5 项里随 R5 一起翻硬闸、退出本表**；后者进
      `RETIRED_RATCHETS`（`HARD_GATE_RULES` 已覆盖全部 90 条，棘轮车道无成员）。
      `.gate-executor-ledger.json` 登记为**非计数棘轮**：给它加条目是正常用法，硬要拒涨
      等于把登记流程堵死 —— 这类「`--update` 不拒涨是对的」以后也必须写明理由。
- [~] **E6 无 bundle 体积门禁 / 变异测试 / a11y 自动化**。**a11y 自动化那一格已接上执行者**：
  `tests/a11y-axe-stories.test.ts`（已进 C 组固定清单，唯一出处在
  `scripts/affected-tests/affected-tests.mjs` 的 `FIXED_STRUCTURAL_TESTS`）把
  `src/components/ui/*.stories.tsx` 的**每个故事**在 jsdom 里逐个渲染后跑 `axe-core` ——
  补的是既有那道判据（`scripts/gates/check-a11y-rules.cjs`，规范 06 §6.12）回答不了的一半：
  那边判「规则开关 ⇄ 台账」，规则开着、代码照样能渲染出一枚没有名字的按钮。
  违规与「这一档拿不到状态的故事」都登记在 `scripts/gates/.a11y-axe-known.json`，
  **双向不陈旧**（新违规 ⇒ 红；修好了登记还在 ⇒ 也红），**没有 `--update`** ——
  判红时打印逐字可粘的候选清单，并把同一份候选写到系统临时目录，但判据自己不写回登记表
  （不许有「跑一下就绿」的出口）。实测（按 Storybook 语义渲染之后重数）：**8 条
  `(组件, 规则)`** / 20 个故事渲不出来（`command.tsx` 那 4 条的原因是 jsdom 没有
  `ResizeObserver`，其余三族要 Storybook 那侧的 provider）/ 单文件 ~41s。
  ⚠️ **这次重数同时订正了这张账自己错过的一次**：此前登记的 11 条里有 **7 条是执行者的
  形状造成的假存量**（它按 `createElement(meta.component, story.args)` 渲染、不跑故事的
  `render`、也不合 `meta.args`，于是裸组件拿不到 `children`，axe 报「按钮没有名字」），
  而「55 个故事需要 decorator」里也有 41 个是同一个原因；同一轮**露面 4 条真违规**
  （`button-group` / `field` / `item` / `select`），已按负债登记。教训写进执行者的文件头
  第 ④ 条：**判据的输入形态与被判对象不一致时，红与绿都不是事实**。
  两类规则显式关掉并逐条写明理由：页面级（`region` / `landmark-*` 等）对裸渲染的单枚
  组件没有意义，真落点在 e2e（E3″ —— 每日那一格已经真跑全档 81 条，缺的是真登录态，所以
  页面级规则要在那一格才判得动）；**需要真实绘制的三条**
  （`color-contrast` / `label-content-name-mismatch` / `link-in-text-block`）要字体度量、
  伪元素 `content` 与生效的 CSS，jsdom 三样都没有 —— 硬判只会得到 `incomplete`
  而被「只收 violations」这一档丢掉，那是结构性假通过。这三条的判点是 Storybook 的
  a11y 面板（真浏览器 + CSS 生效，人现场看某一棵树），**机器那一格仍按空记**（本条目的
  这一行不因为它被关了就声称覆盖到了）。
  另两格仍是空的：bundle **只有分析没有门禁**（`pnpm analyze` 走 Next 16 内置
  Turbopack 分析器 `next analyze`，#2538；曾是 webpack 上的 `@next/bundle-analyzer`，
  已删）；变异测试**无任何工具**，仓内现况是「每条判据配人工反向变异并记档」
  的口径（本条目 E5 那批与 §11.18.4 都是这么做的），自动化变异这一格的落点与成本分层
  （跑不动进钩子）需要先定口径。
- [x] **F1 零 i18n（已判：仅中文，不做 i18n）** —— [承接单 7182](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7182)：决策已落到 [overview §7.3](../product/overview.md)。结论是**不装 i18n 库、不抽文案 key、不做 locale 路由与语言协商**，界面文案中文硬编码；`<html lang="zh-CN">` 在 `src/app/layout.tsx` 与 `src/app/global-error.tsx` 各写死一处，那是**声明页面真实语言**（读屏与浏览器翻译的输入），不是遗留。理由：目标用户是中文使用者，产品文档 / 文案词表 / 验收口径全按中文定义；侵入面是全仓 28 个工作区视图加全部组件文案；半套 i18n 比没有更贵，所以明确不预埋。退出条件写在 §7.3：将来要面向非中文用户时先立单评估侵入面，并同批把 `lang` 改为随 locale、补形状判据；现状仅评审。
- [ ] **F2 页面级骨架仍缺（已取舍：不做整页过渡，要动它先补页面级 `loading.tsx`）** —— [承接单 7183](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7183)：`global-error.tsx` **已在**（`src/app/global-error.tsx`）；`error.tsx` 1 份 / `loading.tsx` 2 份（6 个 `page.tsx`，loading 仅根路由与 `/workspace` 全屏壳这一档）、`<Suspense>` 1 处，页面级骨架仍缺。整页过渡按原评估单 1437 已取舍为**不做**（口径见 [02 §2.7.2](../standards/02-性能规范.md)），要动它得先补页面级 `loading.tsx`。
- [x] **F3 `next/image` 0 处 / 6 处 `<img`（已判：不迁 `next/image`；`no-img-element` 刻意 off，另有 P18 硬闸兜底）** —— [承接单 7184](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7184)：① 「不迁 `next/image`」的评审结论已回流（原评估单 6253 已关）：生产代码里 `<img>` 只有 `src/components/ui/media-thumbnail.tsx` 一处（唯一媒体出口，收口了原先 18 处裸写调用点），图片 `src` 是 ComfyUI 本机产物 / blob URL / 用户本地文件，不进 `/_next/image` 优化器，16.5 的实验安全模式在本仓没有可保护的对象；退出条件 = 将来需要服务端图片优化（多尺寸 / AVIF / 远端图片缓存）时再评估并在 `next.config.js` 记理由。② 旧证据 `eslint.config.js:185-192` 已随 eslint 退役删除；TS/TSX 判决面（`oxlint.parity.config.mjs` 的 TS 档 `scripts/lib/oxlint-parity-ts-rules-a.mjs`）里 **`nextjs/no-img-element` 是刻意关闭的**（不在 TS 规则清单里；只有 `scripts/lib/oxlint-parity-overrides-a.mjs` 对 `*.config.*` 与 `scripts/**/*.js` 两档开，不含 JSX 视图），不是「开着而没报」。③ 6 处 `<img` 的构成：`src/components/ui/media-thumbnail.tsx` 的出口 1 处 + 5 个 `*.test.tsx` 夹具（`SpriteSheetPreview.playback.test.tsx` / `SpriteSheetPreview.test.tsx` / `FaceLibrary.test.tsx` / `ResearchLibraryView.test.tsx` / `StyleLibrary.test.tsx`）；视图层裸写 `<img>` 的真正守卫是 `scripts/gates/check-ui-primitives.cjs` 的 **P18 硬闸**（命中即阻断，出口 `MediaThumbnail`；`components/ui/**` 基元自身与 `*.test.*` 不在扫描面），现行实测 90 条硬闸 0 命中，不是扫描面漏盖，无需另立单。
- [x] **F4 无离线能力（已判：不做 PWA 式离线，离线语义已写清）** —— [承接单 7185](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7185)：结论是**不做 service worker / `navigator.onLine` 判据 / 离线队列**——桌面形态（壳 + 本机 Next 服务 + SQLite + 产物目录 + 随包静态资源）没有要缓存的外网站点，也没有等联网重发的持久任务（本地任务落 task 表由本地执行器排队，远端模型通道不产生任务行）。离线语义按三类对象写清：应用本体断网可用（`next/font` 构建期自托管，运行期不取 CDN）；本机服务可达性只看服务本身能否应答（本地应用服务 online / offline / stale 三态，ComfyUI 有生命周期与可达性判据）；远端 LLM / 工坊直连 / 更新检查 / 崩溃上报等可选远端能力不可达时如实报错、不静默降级。`zustand/middleware` 的 `persist` 未用与 `localStorage` 116 份属界面状态持久化实现选择，不是离线缺口，不做迁移。口径见 [overview §7.1](../product/overview.md)；证据：`src/app/layout.tsx`、`src/lib/llm/http-failure.ts`、`src/components/message-center/hooks/use-app-service-message-log.ts`、`src/lib/shell/app-update-client.ts`。
- [x] **F5 虚拟列表 / `next/dynamic`（已判：不再写死数字，由规范 §2.6 接住；候选 List 已核）** —— [承接单 7186](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7186)：原写「虚拟滚动仅 2 处；`next/dynamic` 仅 2 处」是 2026-08 的旧读数，现已漂（本轮 `useVirtualizer` 7 份文件、`next/dynamic` 10 处命中，其中含注释 / 测试与 `lazyView` 工厂，不能当准确计数）。结论：**条目不承载数字** —— 大列表必须虚拟滚动由 [02 §2.6](../standards/02-性能规范.md) 接住；现有真正的大列表容器已落实（历史卡片网格 / 队列行 / 模型库 / 项目产出 / 工作流库 / 节点预览走 `useVirtualizer`，日志面板 `VirtualLogList` 走自研窗口计算）。`src/components/**/*List*.tsx` 候选逐一看过：其余为固定分组预设（`ConsolePresetList`）、表单错误（`validation-error-list`）、浮层选项（`option-list-popover`，自带 `max-h-72 overflow-y-auto`）、单集分镜左栏（`FilmStudioShotListPanel`）或列表子件（`WorkflowLibraryListParts` / `WorkflowList*` 等），不属于无上限大列表；未发现需要另立单的长列表缺口。退出条件：新增无上限 / 大批量列表时按 02 §2.6 虚拟化。
- [~] **F6 Storybook 已接入（ISSUE #1381），可视回归仍未接**；UI 复用**存量已清零**（ISSUE #1811 收尾：P 系列 90 条全在 `HARD_GATE_RULES` 里，基线 `scripts/gates/.ui-primitives-baseline.json` 的 `total: 0` / `rules: {}`；此前记的「78 条违规」是历史读数、行号 `:18` 也已不存在）。证据：`.storybook/`、`package.json` 的 `storybook` / `storybook:build`、那份基线文件的现值。剩余的一格是**页面级视觉回归** —— 这一档已经整档撤掉（规范 11 §11.8），
  现在**没有任何自动判据**，靠 review 看图；Storybook 本来也不替代它。
  **已加的两层判据**（同批）：故事文件的**枚举来源**由
  `tests/storybook-cva-variant-source.test.ts` + `node scripts/devtools/storybook-check.mjs`
  守着（`cva()` 返回的是函数、运行期没有 `.variants`；以及手写清单漏档）。
  判据上线时当场抓到 `button.stories.tsx` 漏列 `icon-sm` / `icon-lg` 两档
  —— 而这两档全库有 46 处在用，口径见规范 16 §16.2.3.4。
  **组件覆盖率**随后从「写在 `guide-storybook.md` 里的一句话」升成棘轮判据
  （`tests/storybook-component-coverage.test.ts` + 同一份门禁，台账
  `scripts/storybook-checks/coverage-ledger.mjs`）：分子只许升不许降，分母
  （`ui/` 的可预览文件数）变了要同批回答「新增的那个为什么没有 story」。
  这一格因此**不再是文档里的数字** —— 口径见规范 16 §16.2.3.5。
  当前覆盖 `scripts/gates/.storybook-coverage-baseline.json` 里的实测值；没有 story 的
  组件逐条理由（hook / 只有出错时才渲染的边界件 / 被别的基元 import 的部件…）
  也写在那份台账里，不是一张赦免名单。
  **「有数据依赖」那一批已收口**（同批）：先搭了「Args → 数据源」的注入层
  （`.storybook/data-sources.tsx`，口径见规范 16 §16.2.3.6），再给它写 story。
  复核时纠了一件事 —— 「有数据依赖」此前用得太宽，其中一大半其实是
  **纯 props，只是有几个 ReactNode 参数**（`field` / `seed-mode-button` /
  `option-list-popover` / `segment-popover`）或**结构化入参**
  （`studio/RequiredSummary` 吃 `WorkflowIOMap`）；真正需要注入层的只有
  「吃一条真链路 / 一层真上下文」那一档。同批新增 `Studio/` 与 `Workshop/`
  两个 story 分组。`ui/` 有 story 的组件数 21 → 34（棘轮基线同批改）。
  **注入层刻意不 mock**：拿不到真数据时画的就是「拿不到」（`media` 源留了一个
  故意不存在的 `missing.png`，名字写错则抛错）。跨源那道门槛（应用不回 CORS）
  是**刻意不绕**的，写明在 §16.2.3.6 —— 于是 tRPC 那一族 story 在画布上验的
  是「界面在后端不可用时的形态」，那恰好是真机上最难复现的一档。
  **故事「面」也补上了判据**（同批）：覆盖率台账只看「文件名 ↔ 故事文件」，
  于是四种**构建全绿、画布也画得出来**的漏法一个都拦不住 —— 故事缺 `title`
  （Storybook 按路径自动生成条目，落哪个分组取决于推导规则）、真组件没接上
  （画布上摆的是别的东西）、新写的故事没给必填 props 的 `args`（组件在画布上抛
  `Cannot read properties of undefined`，与 §16.2.3.4 那轮踩的坑同形）、
  同目录两套分组前缀（分组靠人写 `title:` 维系）。判据
  `scripts/storybook-checks/story-surface.mjs` + `tests/storybook-story-surface.test.ts`
  （进固定清单），门禁挂在 pre-commit D 组（`--changed`）。第四档**只挡新增**
  —— 存量那 86 份的必填项多由「子件 + 默认值」或注入层的 `sourceName` 兜住，
  逐条白名单会变成第二份赦免名单。上线时当场抓到一处真漏档：
  `ui/simple-key-handler.stories.tsx` 从来没有 `title`。口径见规范 16 §16.2.3.8。
  **页面级视觉回归那一半已经整档撤掉**（曾经在 ISSUE #1381 那一批补到 5 份 spec /
  10 张截图 / 两档平台基线，后被删除）：理由是收益比不成立 —— 结论只在录过基线的那台机器上
  成立（基线名带平台 ⇒ 两档两套 PNG，而两档的差异落在字形光栅化上）、平台名担保不了字体栈
  （同一个 `-linux` 名下缺 CJK 字体的容器差 1767 像素）、每屏的录制输入面要显式登记
  （实测一份只桩了 2 格的首页 spec，真实链路上有 16 个 `/api/**` 由机器在答）、
  每次过期都要人逐张看图定性 —— 而覆盖的是一小撮代表屏。口径与「撤掉之后归谁」见
  规范 11 §11.8。**组件级那一侧不受影响**（Storybook 仍在，它判的不是同一件事）。
  **画布层注入的 handle id 全局口径**也补齐了（同批续，ISSUE #1381）：`flow-canvas.tsx`
  的 `twoNodes` / `fanOut` / `mixedKinds` 三档一度**一条连线都没画出来** ——
  场景把 handle 写成 `"1:model"` 这种「看着很像」的短序号，而真画布上两套口径
  各管一侧（输出端 `` `out:${name}` ``（`OUTPUT_PORT_HANDLE_PREFIX`）、输入端
  `ioKey`），第三种形状两侧都不匹配 → React Flow **静默丢弃整条边**（不报错、
  控制台干净、构建与门禁全绿，真浏览器数 `.react-flow__edge` 量到 `0`）。
  旧判据按**一张手写的真端口表**判，只认 `output` / `inputImage` 那对条件端口 ——
  它守住了 `filledProject`，却完整漏掉这三档，因为后者的形状不在那张表的取值域里。
  现在按**两侧现算交集**判（场景侧取边声明的 handle，渲染器侧取 `PortDemoNode`
  实挂的 `<PortHandle id>`，锚在它的 `rows` 上取），且两侧都得非空。口径见
  规范 16 §16.2.3.12。
  **business 目录的第四层注入：消息中心**（同批续，ISSUE #1381）：
  `MessageCenterButton` / `MessageCenterPanel` 的入参只有 `children`，从 props
  那侧看是纯展示件 —— 而数据住在 `message-center-store`（zustand）里。
  `.storybook/message-center-sources.tsx` 让 story 声明**「哪一处生产方在生产」**
  （更新检测 / dev server 重启 / 陈旧实例），文案由生产方**现算**、条目走真
  action `push()`（不 `setState({ messages })` —— 那条 id 生成曾经就是
  「删一条把另一条一起删了」的根因）。与前三层不同的一个接线点：面板是全屏的
  而外壳**全局**挂它，于是「面板开着」的场景会把按钮自己的 story 整个盖住 ——
  出口是 `parameters.messagePanelHidden: true`。口径见规范 16 §16.2.3.14。
  **同批由新 story 的截图抓到一处真缺陷**：那颗「标记已读」的 `<Button>` 缺
  `h-auto`，落进缺省档的 `h-8`（32px **定高**），而它的内容是「标题 + 正文」
  且正文可能多段（陈旧实例那条 `body` 就含换行）—— 实测 `<li>` 高 62px、
  正文底 205px，**超出卡片下沿 39px**、两张卡片叠在一起；修后 117px。
  `tsc` / oxlint（零警告）/ 构建 / 既有门禁全绿，只有截图看得出来。
  判据 `tests/storybook-message-center-sources.test.ts`（7 条，进固定清单）。
  ⚠️ 写它的过程中有**四处**断言自己先假绿过（`toContain` 被 import 行满足、
  被解释口径的注释满足、非贪婪正则从更前面那颗同标签起匹配）—— 四条现在都按
  「剥注释 + 定位到具体那一处」判，并做了七向变异实测，形状记在 §16.2.3.14。
- [x] **F7 metadata 脚手架默认值（已判：不做 Web SEO / manifest，metadata 已保留最小三项）** —— [承接单 7187](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7187)：`src/app/layout.tsx` 根 `metadata` 已有 `title`（模板 `%s · Comfy-APP`，`settings` / `workshop` / `workspace` 三个 layout 与 `models` / `ui-kit` 两个 page 还各有自己的 `title`）、`description`、`icons`，原写「脚手架默认值」已过期；缺的只是 `openGraph` / `robots` / `manifest` / `sitemap`（`src/app` 0 命中）。结论是**不做**：本产品是 Tauri 桌面应用（`src-tauri/tauri.conf.json`，窗口标题由 `src-tauri/src/lib.rs` 设定），没有公网可索引页面 / 分享卡片 / PWA 安装面，浏览器形态仅开发态。口径与退出条件见 [overview §7.2](../product/overview.md)；证据：`src/app/layout.tsx`、`src-tauri/tauri.conf.json`、`src-tauri/src/lib.rs`。
- [x] **F8 已上线（Onboarding —— FR-WS-14）**：`docs/product/feature-catalog.md` 的 FR-WS-14「新手引导」标「已上线」，代码在 `src/components/studio/onboarding/`；快捷键不是「仅一处命令面板」——`useHotkey` 的调用点 36 处。
- [x] **F9 更新无回滚** —— [承接单 7188](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7188)：通道 / 签名那半已由 FR-MC-04 承接；本单补了回滚——安装前备份完整安装载荷（主 exe + node sidecar + static/）与大小 / SHA-256 清单并记录 pending；回滚点准备失败默认阻断安装，用户确认后警告持久化；新版本在 `run()` 早期计入启动尝试，连续启动未达健康阈值时由 helper 恢复整份载荷、校验通过并写回执后才清除 pending（Windows）；前端确认 `/api/health` 与观察期健康后清理 `updater-backup/`；安装失败仅确认仍是旧版本运行时才清除 pending；状态文件原子写入，损坏文件隔离并留诊断。
- [x] **F10 jsx-a11y 已显式启用**：判决配置 `oxlint.parity.config.mjs` 的 `plugins` 含 `jsx-a11y`，
      `src` 那一面 33 条 `jsx_a11y/*` 规则生效（`scripts/lib/oxlint-parity-ts-rules-a.mjs`）；
      规则开关 ⇄ 台账由 `scripts/gates/check-a11y-rules.cjs` 在 pre-commit 判（官方 recommended
      集合必须全开、每一处偏离都要在 `scripts/gates/.a11y-rule-ledger.json` 登记）。
      原证据写 `eslint.config.js:63-69` —— 该文件已删。
- [x] **F11 800 槽路径哈希分桶碰撞（已判并给出口，承接单 7189）**：TOCTOU 那半已有兜底（`SIDECAR_PORT_ATTEMPTS = 3` 换端口重试，`src-tauri/src/lib.rs` 定义、sidecar 启动循环里换端口）；碰撞那半（`single_instance.rs` / `app-port.mjs` 的 `3200 + fnv1a32 % 800`）不改四语言推导公式，改在起服务前识别占位者并快速失败：`reconcilePort()` 主端口被 `foreign` 占用时返回 `blocked`（`launcher-core/port-collision.mjs` 定性：另一份检出的应用服务 / 另一个 Next 应用服务 / 其它程序），编排器不继续起 Next、把撞槽说明与实测空闲的 `COMFYAPP_PORT=<候选>` 出口落进 `run/launch-status.json`（启动页可见）；`pnpm dev` / `pnpm start` 直连入口起 Next 之前同样预检。判据 `tests/port-hash-collision.test.ts` / `tests/port-hash-collision-reconcile.test.ts`。
- [x] **F12 三半已按现值定性（perf 有等价采集 / busy_timeout 是刻意取舍 / 事务边界 32 处且不变量已机器强制）** —— [承接单 7190](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7190)。原记「无 Web Vitals；SQLite 无 busy_timeout；几乎无事务边界」三条都已失真，逐半改写：① **perf**：不引入第三方 `web-vitals` 库，采的是**等价的原生指标** —— `src/lib/perf/runtime-collector.ts` 用原生 `PerformanceObserver` 收 LoAF / 长任务 / 慢交互 / 慢资源 / 堆占用，按批 POST `/api/perf/collect` 落 `log/current/perf/runtime.jsonl`，由 `pnpm perf:report` 汇总；dev 默认开、生产默认关（`NEXT_PUBLIC_PERF_COLLECT=1` 才开）。② **busy_timeout**：**已取舍，不是缺失** —— `SQLITE_BUSY_TIMEOUT_MS = 250`（`src/lib/sqlite/sqlite-pragmas.ts`）只在执行宿主那一侧应用（`src/lib/comfyui/host-runtime.ts` 的 `PRAGMA busy_timeout`），**刻意**不进共享 PRAGMA 列表：sqlite 语句同步执行，等待会把 UI 进程的事件循环钉住整段预算（实测 2.2s 等待期间心跳 0 次），Next 侧保持 fail-fast、争用交给 `comfyui/executor-write-retry.ts` 的有界重试；判据 `tests/sqlite-pragma-sites.test.ts`。③ **事务边界**：`src` 非测试源码里 `.transaction(` 文本命中 45 处，去掉注释里提及该形态的行后代码调用 34 处，其中 2 处是 IndexedDB（`src/lib/appearance.ts`），SQLite 事务 32 处，集中在 `src/lib/core/repository-*` 与 `src/server/{film,project,workshop}/**`；「跨宏任务的语句插进开着的事务」这个真正危险的不变量已由 `src/lib/sqlite/sqlite-tx-guard.ts` 机器强制（代理层记 BEGIN/COMMIT/ROLLBACK，事务期间的越界语句直接抛可行动错误）。所以「几乎无事务边界」不再按缺口记：单语句写本身原子，新加的多语句写必须进事务并由该守卫兜底，「哪些写路径还该进事务」归逐路径评审而不是台账。
- [x] **F13 `unknown` + `as never` 把「调用点形状错了」咽掉（本批补判据并清掉两处实例；实例已随 F13′ 收完）**：
      Prisma→Drizzle 迁移把仓储的投影参数写成 `select?: unknown`，交给 Drizzle 时
      `db.select(select as never)` —— 于是调用点留着 Prisma 的布尔投影
      （`{ id: true, status: true }`）时 **tsc 一声不响**，运行时生成空投影 → SQL 语法错。
      实际后果：`train.cancel` 自那次迁移起每次 500，而这条 router 没有执行者，
      所以没有任何一条红过（`c7a77d19` 那刀补上判据、类型收紧成
      `Record<string, AnySQLiteColumn>`；那处仓储 `repository-lora.ts` 已随后续
      功能调整删除）。
      **本批把「类」变成有判据的东西**：`tests/f13-projection-shapes.test.ts`（进固定清单）判四件事 ——
      ① 非测试源码里每一处 `as never` 都要**逐处登记 + 写清为什么**（新增未登记 = 红；
      登记的那处不见了 = 红；按「文件 + 该文件内次数」记账，不按会漂的行号）；
      ② 投影类参数（名字含 `select` / `projection` / `columns`）的类型不许是
      `unknown` / `any`；③ `.select(… as never)` 这个形状零存在（就是当年那一句）；
      ④ 仓储签名里不许有以 `_` 开头的参数 —— 那个下划线就是「我知道没人用，但我不想删」的写法。
      判的是**形状**而不是语义：`as never` 的语义就是「这里我不检查了」，
      而对编译器按下静音键的地方，坏掉的时候也不会对任何人吱一声。
      **同批清掉的三处实例**（原来都在扫描面的盲区里）：
      · `workflowTemplateRepository.findByIdForUserSelect(userId, id, _select?: unknown)`
      —— 参数名承诺投影、实现是 `db.select()` 全列，三个调用点还在传 Prisma 形状的
      `{ id: true, rawJson: true, … }`。后果是性能而不是 500：详情加载每次把
      `rawJson` 与 `positions` 两个大 JSON blob 整行拖出来，而那份「只取需要的列」
      的清单是空气。改法 = 删掉这个不做实事的方法，元数据那一读换成**真投影**
      （`findSourceMetaForUser` + `SOURCE_META_COLUMNS`），另两读改吃已有的
      `findByIdForUser`（行为一字不变 —— 它们本来拿的就是整行）。
      · LLM 回来的景别：`parseShotsFromJson` 把它声明成 `string`，下游
      `shotType: s.shotType as never` 塞进 `Shot` —— 等于「模型返回什么景别就存什么」。
      现在收在**解析边界**（`normalizeShotType`），并补一条用例钉住清单外的值必须回落
      默认档（变异核过：把 passthrough 写回去 → 恰好这一条红）。
      · 顺带照出**同一份清单被抄了四遍**：`ShotType` 联合、`VALID_SHOT_TYPES`、
      `prompts.ts` 里的 `SHOT_TYPES`、`StoryboardPlanner.parts.tsx` 里又一份下拉选项。
      现在 `SHOT_TYPES` 是唯一出处（联合由它派生），其余三处吃它。
      **这一族另一半仍然只有执行者能发现**（「一个 procedure 从迁移那天起就是死的」），
      那一支已随 E3 收口成判据（`tests/trpc-surface-executors.test.ts`）。
      证据：`tests/f13-projection-shapes.test.ts`、`src/lib/core/repository-workflow-template.ts`、
      `src/lib/workshop/types.ts`（`SHOT_TYPES` / `normalizeShotType`）、
      对应的 changelog 碎片（已随归档清理）。
- [x] **F13′ MCP 工具的写侧入参没有域内校验（本批修复；同族另一处另立 F13″）**：
      `src/server/mcp/workshop-mcp.ts` 的 `workshop_set_characters` / `workshop_set_storyboard`
      原本把 inputSchema 写成 `z.array(z.any())`，再 `as never` 压进 `Character[]` / `Shot[]`。
      与其他几处「桥接第三方签名」不同 —— MCP 是**外部客户端可以随便发的边界**，而这两个工具
      是**整幅覆盖**草稿并落库。具体后果（不是"类型不安全"这种抽象说法）：
      `styleTags` 给成字符串时 `buildCharacterPrompt` 先过 `c.styleTags.length`（字符串也成立）
      再 `.join()` → TypeError 打断写入路径；`characterIds` 同理被 `rebuildShotPrompts` 的
      `.includes` 用掉。
      修法：`~/lib/workshop/types` 出一份**贴着接口的写侧契约**（`characterInputSchema` /
      `shotInputSchema` + 两个 list 版本），工具直接引用它，`as never` 随之消失
      （**tsc 现在验的是真的** —— 契约产出的是真 `Character[]` / `Shot[]`）。口径四条：
      只有「缺了就没法被引用」的必填（id / name / index）；可缺省的补默认（文本 `""`、
      列表 `[]`，因为下游无条件读取）；**必填枚举严格**（`status` 脏值走拒收）、
      **可选枚举认不出当没给**（`motion: "hyper"` 不落库也不因它拒收整批）；
      `positivePrompt` / `prompt` 一律空串占位，由服务端 `rebuild*Prompts` 重算 ——
      输入里带什么都不信（否则外部可绕过重算直接指定最终提示词）。
      ⚠️ **一条只有落笔时才知道的事**：MCP 的入参校验发生在 SDK 从 zod 推出的
      **JSON Schema** 上，不是 zod 本身。`z.unknown().transform(normalizeShotType)`
      在那一层是「非可选」，于是「模型压根没给景别」这个最常见的情况会被直接拒
      （实测 `expected nonoptional, received undefined at shots[0].shotType`）。
      正解是 `.default(...)` + `.transform(...)`：JSON Schema 里是带 default 的可选字段，
      zod 侧缺值先补默认再归一。
      判据两层：① `tests/f13-projection-shapes.test.ts` 的登记表里**这两条已删**
      （登记失去记账能力就是白表），并新增一条「MCP 面的 inputSchema 里不许出现 `z.any(`」
      （含合成反证；变异：把契约换回 `z.array(z.any())` → 恰好这条红）；
      ② `src/server/mcp/workshop-mcp.test.ts` —— 这一层**此前的 17 条工具零执行者**，
      现在走真的 `client.callTool`（内存 transport，不是直接调 handler：handler 实测
      **不做校验**，喂 `{a:""}` 会原样进 callback）逐条点名「翻译到哪个服务端出口」，
      并判「拒收时 orchestrator 一次都没被调用」。门槛按实测 100 满档登记
      （`coverage.include` + `thresholds` 两处同批）。
      **同族另一处 → F13″**：`src/lib/workshop/draft-sync-shared.ts` 的 `parseDraftDto`
      只校验容器（`Array.isArray`），元素仍是 `obj.characters as Character[]` /
      `obj.shots as Shot[]` 强转。它该复用本批这份契约，但读的是**用户自己的草稿**——
      「脏元素是丢弃还是保留原样」是数据保全决策，不是一次类型收口的顺带项，
      先定口径再动（丢弃 = 静默丢用户数据；保留 = 这处继续不校验）。
      证据：`src/lib/workshop/types.ts`、`src/server/mcp/workshop-mcp.ts`、
      `src/server/mcp/workshop-mcp.test.ts`、`src/lib/workshop/draft-sync-shared.ts`。
- [x] **F13″ 草稿同步路径的元素级判据（口径已定，本批落地：脏元素留着 + 标出来 + 给界面出口）**：
      `src/lib/workshop/draft-sync-shared.ts` 的 `parseDraftDto` 只判容器
      （`Array.isArray(obj.characters)`），元素是 `as Character[]` / `as Shot[]` 强转 ——
      于是「数组里躺着一个 `styleTags` 是字符串的角色」照样能从 localStorage 进服务端镜像，
      与 F13′ 修掉的 MCP 那一格是同一个洞、不同的门。
      **口径（用户定）**：不丢弃也不放过 —— 认不出的元素**原样保留**，整份草稿标成
      「需要修复」，并在界面给出口（硬规则 4）。丢弃 = 静默删用户自己的数据且没有撤销；
      继续不判 = 脏值照样喂进 prompt 拼装与 React key，现场是「生成结果莫名其妙」或
      「两行卡片长得一模一样」，比丢数据更难归因。
      落地三件：
      ① 唯一判据 `src/lib/workshop/draft-integrity.ts` —— 三类元素共一张检查表，
      **只报「下游无保护解引用会真出事」的字段**（每条 `reason` 写着炸在哪：
      `styleTags` 非数组 → `.join` 抛错；`prompt` 非文本 → `shot.prompt.trim()` 抛错；
      缺 `id` → 生成任务回写找不到这一镜；`status` 不在 `SHOT_STATUSES` → 完成度计数
      算错一边）。**可选字段整体缺席一律不报** —— 否则每条老草稿都被念一遍，
      提示条三天内就会被人当成噪音关掉（误报一片的判据比没有判据更糟，口径同 E9 那条）。
      值域直接引 `types.ts` 里那份 `SHOT_STATUSES`（新增一个状态不必改判据）。
      ② 判据是**读时派生**，不是草稿里的一个字段 —— `workshopDraft` 表一列一字段
      （`src/server/db/schema.ts` 的 `scenes` / `characters` / `shots` 各是一个
      `text({ mode: "json" })` 列），往 DTO 顶层加字段**没有落库的家**：`draftToRow`
      不认识它，写进去就在下一次读时消失。派生还顺带白拿一条性质：结论永远与当下这份
      数据同版本，不存在「数据修好了而标记还挂着」这种镜像对不上（那正是画布镜像那一族
      的账，见 `~/lib/project-canvas/sync-notice`）。
      ③ 出口 `src/components/workshop/DraftIntegrityHint.tsx`：常驻横幅（汇总句 +
      「是哪几条、坏在哪」的清单 + 跳到那一类元素所在的屏）。刻意**不复用** `notice`
      那条通道 —— 它说的是「刚发生了什么事」（新提示整条替换旧提示、可关闭），
      而这里是数据的当前状态，关掉等于把脏数据藏回地毯下；也刻意**不复用** `StageHint`
      （那块写死「去完成 →」，为省一个文件把「数据坏了」指成「你还没做完」是把话做错）。
      方向是视图 import lib：判据那一侧不认识页签（`Tab` 属于视图层，硬规则 22），
      `KIND_TAB` 那张映射表留在组件里。
      两扇门共用一份判据：服务端镜像（`parseDraftDto`）与浏览器缓存
      （`draft-store.ts` 的 `parseDraft`）现在都在文件头写着「元素原样留着，形状问题
      去那儿判」，新增第三种元素或加**必填**字段时判据表要同步。
      判据面 34 条用例（`draft-integrity.test.ts` 27 + `DraftIntegrityHint.test.tsx` 7）。
      其中一组是**配对断言**：同一份脏数据喂 `parseDraftDto` 之后，
      ① 那条元素必须还在原下标上（改成过滤就是红 —— 那是静默删用户数据），
      ② 它必须同时被 `auditDraftElements` 点名（漏判就是红 —— 那是「保留=不校验」的老路）。
      两边各红一次才算锁住「留着但不许静默」这条口径。另有双向不挑刺证明：
      干净草稿（含可选字段缺席、空数组）一条都不报 —— 只测脏的那一半，
      判据会一路报到把正常数据也念成坏数据。
      ⚠️ 覆盖：判据本体四维满档；出口组件分支 **87.5 实测 → 门槛 85**，没盖到的那一支是
      `lines[0]?.tab ?? "script"` 的右半边，**按构造不可达**（`issues` 为空时组件已经早退）。
      没有为了凑数去 mock 一个「有问题但一条元素都组不出来」的输入形状 ——
      那测的是今天不存在的输入，数字好看而判据是空的（口径同 §18.6 与上面 `if (!dir)` 那批）。
      证据：`src/lib/workshop/draft-integrity{.ts,.test.ts}`、
      `src/components/workshop/DraftIntegrityHint{.tsx,.test.tsx}`、
      `src/components/workshop/{WorkshopStageBody.tsx,hooks/use-workshop-pipeline.ts}`、
      `src/lib/workshop/{draft-sync-shared.ts,draft-store.ts}`、`vitest.config.ts`。
- [x] **P3-1 无 `.editorconfig`（已判：不做）** —— 格式判决面只有 `oxfmt` 一处（`.oxfmtrc.json` + `pnpm exec oxfmt`，门禁 `scripts/gates/check-format.cjs` 在提交钩子上强制）；`.editorconfig` 在本仓没有任何机器执行者，只是编辑器提示，且 `oxfmt` 本身会读 `.editorconfig`，再加一份等于立第二个格式出处、冲突时谁优先没有判据。
- [ ] **P3-2 tsconfig 两条关闭的严格开关缺专项评估** —— [承接单 7247](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7247)：`exactOptionalPropertyTypes` 关（实测 854 处存量，与 Zod / React 可选属性交互）、`noPropertyAccessFromIndexSignature` 关（实测 6683 处存量，`process.env` 风格访问），口径在 `docs/standards/05-类型安全.md` §5.0 编译器开关表（与 `tsconfig.json` 双向对账，`tests/tsconfig-switch-doc-parity.test.ts` 守着）；同表第三枚关着的 `isolatedDeclarations` 与 `allowJs` / `noEmit` 冲突、本仓不采用，不在评估面。
- [x] **P3-3 `/api/update-check` 无鉴权回显变更指纹（复算：仍不挂鉴权，但改挂「重副作用 GET」那把闸）** —— 本端点不挂鉴权：单用户模式鉴权不构成边界，回显的也只有相对路径 + 内容 sha256 指纹（无 CORS 放行头，跨站页面读不到响应）。但「只读 `GET` ⇒ 无副作用」这条前提**不成立**：它每次请求都要对 `RESTART_ROOTS` / `RECOMPILE_ROOTS` 做文件指纹扫描（成本随车库规模增长），跨站页面可用 `<img src>` / 导航（**不带 `Origin`**）反复触发、同网段直连还能绕过浏览器那层判据 ⇒ 写端点那套「无 Origin = 本机工具」的闸在这里恒放行。现在它挂的是 `~/server/lib/read-side-effect-guard` 的 `rejectUnguardedSideEffectRead`（跨站 + `Sec-Fetch-Site` + 回环三项判据 → 10s / 30 次限流），扫描本身再套 3s 缓存 + 单飞（并发请求共享同一次扫描）。判据面扩到 `GET` 的防复发硬闸是 `scripts/gates/check-read-side-effect-guard.cjs`（与写端点那两条同档进 pre-commit 的 D0）。（入口层的 `Host` 白名单是另一道门、每个请求都过，见 `src/server/lib/same-origin.ts` 的 `rejectDisallowedHost` 与 `src/lib/network/request-host-allowlist.ts` —— 它挡的是浏览器 DNS 重绑定，不属于同源闸这一族。）
- [x] **P3-4 `comfyapp://` helper 需单独审计（已划掉：已有测试配对）** —— `scripts/devtools/comfyapp-open-folder.ps1` 只认 `comfyapp://open?path=` 形态，`GetFullPath` 归一后只允许落在 `<root>\generated`（多检出共享产物根 `COMFYAPP_GENERATED_ROOT` 与 TS 侧 `generatedRoot()` 同形），越界即拒；该白名单根与 `generatedRoot()` 的配对由 `tests/artifact-layout-single-source.test.ts` 跨语言守着（OS 侧第二道闸）。
- [x] **P3-5 双 TS 版本导致构建 / 门禁语义不一致（已记取舍）** —— `typescript` 是 TS6 别名包（`npm:@typescript/typescript6`），Next 内嵌类型检查认不出别名包，所以 `next.config.js` 显式 `typescript.ignoreBuildErrors: true` 并用 `experimental.useTypeScriptCli: true` 钉住（Next 16.4.6 起按 bin 元数据解析、`tsc<N>` 兜底）；类型正确性由独立的 `tsc --noEmit`（TS7 native，CI 门禁）保证，`useTypeScriptCli` 的取值与解析到的 TS 能力配对由 `tests/turbopack-tracing-excludes.test.ts` 守着（AGENTS 硬规则 2 的钉死项）。
- 原「P3 卫生」一条里的另两件（`package.json` 无 `engines`、`cn` / `lucide-react` 版本偏宽）**已不成立**，随拆分删掉、不占条目：`engines.node: >=26.12.1` 已在，`cn` / `lucide-react` 现为 `^0.4.0` / `^1.61.0`。

## 灰度与计划中（需求侧）索引

`docs/product/feature-catalog.md` §2 状态列为「灰度 / 部分实现 / 计划中」的需求，在台账里没有逐条重复
（功能目录是状态的唯一出处，本台账不复制清单）。但**灰度项是"已在场但默认不承重"的生产级缺口**，
所以在这里只点一句「它在哪」，不承载细节。清单以目录为准（`pnpm dev:next` 会现算）。

- 其余灰度 / 部分实现 / 计划中的需求：见 `docs/product/feature-catalog.md` §2 与 §3
  「灰度与计划中（需求侧）」那一行（本节不重抄）。

## 未勾项承接单索引

本台账每条仍开放的 `- [ ]` 项都挂着一张承接单（平台单是唯一状态源）。上面条目的链接指向这里列出的号；
**单的状态以平台为准**，台账只留一句话 + 链接，不再承载细节（细节在单里）。

| 条目 | 承接单                                                        | 一句话                                                                                                       |
| ---- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| P0-3 | [7158](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7158) | 客户端崩溃上报缺 DSN（`instrumentation-client.ts` + ErrorBoundary 真上报）                                   |
| P0-4 | [7162](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7162) | Sentry release / source map（含 D4 的 release/tags/离线缓冲）                                                |
| P0-6 | [7163](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7163) | 代码签名 / 公证（两套外部凭据）                                                                              |
| A1   | [7164](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7164) | `loginRequired` 是死字段（登录流程已移除、全仓无读者）                                                       |
| A9   | [7165](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7165) | 限流覆盖面：已收（REST 写路由 26/26、tRPC mutation 全量档、硬闸防复发）                                      |
| B1   | [7166](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7166) | capability remote 源对回环通配 + updater/process 权限（已修）                                                |
| B2   | [7167](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7167) | 生产路径 2 处 expect/unwrap（`Builder::build` 与 `Url::parse`）                                              |
| B6   | [7170](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7170) | 已收：Linux 真跑 `tauri build` 出 deb / rpm / AppImage 三包                                                  |
| B8   | [7172](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7172) | 退出无二次确认                                                                                               |
| C1   | [7174](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7174) | 已收：`license:check` 进每日档 + 桌包附 `THIRD-PARTY-NOTICES.txt`（产物层核在位）                            |
| D2   | [7179](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7179) | 日志级别只在启动期定一次                                                                                     |
| D4   | [7162](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7162) | 同 P0-4                                                                                                      |
| E1   | [7181](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7181) | `readdir` 自扫的用例不在受影响用例图上                                                                       |
| F2   | [7183](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7183) | 页面级骨架只有全屏那一档                                                                                     |
| F9   | [7188](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7188) | 更新无回滚（已补回滚：完整载荷备份 + 启动健康阈值回退 + 回执确认 + 健康确认后清理备份；通道那半归 FR-MC-04） |
| P3-2 | [7247](https://cnb.cool/moon-read/comfy-app-t3/-/issues/7247) | tsconfig 两条关闭的严格开关缺专项评估                                                                        |

**怎么核对这张索引仍对吗**（只在平台上读，不新写扫描器）：`pnpm dev:next` 的「开放工单」那一格列的就是
平台当前 open 的工单；`pnpm ship --status` 是同一条读路径对单张单的状态回读。

## 规范状态

已固化:12(结构/命名/卫生/防线)、13.5(本地提交门禁)、03 §3.1(v4 规范
类名)、TESTING.md(分层策略/覆盖率棘轮)、reviews/(两轮审查归档)。
待补:无——新缺口按上表滚动进入对应章节。
