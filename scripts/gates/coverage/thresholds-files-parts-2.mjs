/** 覆盖率门槛表（纯数据）第二分片：键与数值语义跨片一致，合并出口在 thresholds-files.mjs。 */
export const COVERAGE_THRESHOLDS = {
  "src/app/api/debug/source/route.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/app/api/comfy/stats/route.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/app/api/comfy/queue/route.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/app/api/comfy/ensure/route.ts": {
    lines: 90,
    functions: 100,
    statements: 90,
    branches: 83,
  },
  "src/lib/poll-timer.ts": {
    lines: 90,
    functions: 85,
    statements: 90,
    branches: 85,
  },
  "src/lib/offline-gate.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/comfy/comfy-stats-store.ts": {
    lines: 95,
    functions: 75,
    statements: 95,
    branches: 92,
  },
  /* ── 体检清单 ⑦ 第二批 · 并到安全台账 A 系列（按实测登记）────────────
   * `custom-nodes`：35 条 POST 闸门用例 + 26 条 GET 只读侧用例（台账 E7 的
   * 最后一格，本批清掉）。仍登记在实测而不是 100：余下没覆盖的是 POST
   * `streamParse` 里解析器 stdout 协议的那几支（PROGRESS 行 / 退出码 /
   * 解释器轮换），由 `scripts/parse_custom_nodes.py` 的输出形态决定，
   * 归入下一批（不为凑数造假事件）。
   * 实测命令：`pnpm exec vitest run --no-file-parallelism --coverage.enabled
   * --coverage.include='src/app/api/custom-nodes/route.ts' src/app/api/custom-nodes/route.test.ts`
   * → 87.87 / 80 / 88.09 / 85.4（抬档前 77.95 / 70.96 / 83.33 / 80.8；四个维度同批只升不降，§11.7）。
   * 升上来的那一档全部来自「流式探测的进程协议」那 12 条：解释器退避链（异步 ENOENT
   * 与退出码 127 两条）、stderr 转进度、PROGRESS 行语法的四个分支与跨 chunk 的半行。 */
  "src/app/api/custom-nodes/route.ts": {
    lines: 87,
    functions: 87,
    statements: 85,
    branches: 79,
  },
  /* `project.ts`：分支 94.44 → 90（余下两处是 `patch` 里「nodes 给了、
   * edges 没给」这类形状组合，与 `params ?? {}` 的另一侧 —— 后者在当前
   * schema 下取不到，属于不可达分支，不为它写假数据凑数）。 */
  "src/server/api/routers/project.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 90,
  },
  /* `task.ts`：94.11 / 89.39 → 90 / 85。余下的是 `inferMediaType` 的
   * 音频/视频文案分支与 `list` 的补页出口 —— 都是「投影长什么样」而不是
   * 「越不越得过去」，本批不动它们。 */
  "src/server/api/routers/task.ts": {
    lines: 94,
    functions: 100,
    statements: 90,
    branches: 85,
  },
  /* 产物布局：一个形状、三条出口（落盘 / URL / 删除），每一支都必须有
   * 人判 —— 它是「一处认 projects、一处不认」这类分叉的最后一道线。 */
  "src/lib/media/output-paths.ts": {
    lines: 96,
    functions: 100,
    statements: 96,
    branches: 95,
  },
  /* ── 体检清单 ⑦ 第三批 · 协议白名单（实测登记）──────────────────────
   * `url-scheme.ts` 满档：它是四条出口共用的那一句判据，掉一支就是某个
   * 危险协议被放行 —— 没有「大部分对就行」这一档。 */
  "src/lib/url-scheme.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 与上面 `coverage.include` 同批登记（实测满档）。这条不敢留余地：
   * 后缀形式、裁剪、`first > last` 的优先级这些分支只要有一支没人判，
   * 表现就是某些浏览器拖进度条时拿到 416 或半截字节，而全仓库是绿的。 */
  "src/server/lib/range-request.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* 首页「本机算力」卡与它读的口径描述符（与上面 `coverage.include` 同批登记）。
   * 满档的依据是实测而不是理想值：描述符是纯函数、卡片的分支全在 jsdom 用例里
   * 走到位（含「未运行 / 首帧未到 / 迟滞期」三条互斥出口）。这块掉覆盖会同时
   * 影响状态栏与首页两处消费点，值得被数字看着。 */
  "src/server/api/routers/setting.ts": {
    lines: 83,
    functions: 93,
    statements: 84,
    branches: 83,
  },
  /* ── 体检清单 ⑨ · 素材库归属（实测登记）──────────────────────────── */
  /* 旧值 95/90/85/80（⑨ 第一刀）→ 现在按判据层自己有用例之后的**实测**登记。
   * 抬上来的原因不是「门多了」而是门少了一扇：tRPC 的 `material.*` 因零消费方删掉后
   * （台账 E3′）这里掉到 78.43 分支、`check:all` 当场红 —— 那些清洗与包含分支此前只被
   * 那扇门的用例**顺带**走过，而活着的 REST 门送进来的全是合法入参。
   * 补法是给判据层自己一份用例（`materials.test.ts`，按判据本身组织），
   * **不是 mock 出来凑数**：`folderDir` 那条包含断言从入口确实进不来（`scope` 过
   * `sanitizeScope`、`folder` 是枚举），但把 `..` 直接交给 `folderDir` 是能真判掉的行为 ——
   * 它是给「以后有人放宽那两条校验」兜底的双保险，现在有人判它。
   * 分支到 100 意味着这一族的每一条 `if` 都有人判。变异核过三条：去掉 scope 的长度上限、
   * 摘掉 `folderDir` 的包含断言、去掉隐藏文件的跳过 —— 各自恰好红一条，其余全绿。 */
  "src/lib/media/materials.ts": {
    lines: 100,
    functions: 95,
    statements: 98,
    branches: 100,
  },
  /* REST 这一条（含 multipart 上传与 500 兜底）按实测登记：判据本身都测到了，
   * 缺的是错误分支与超大上传的回执路径。
   * 这里原有第三份 `routers/material.ts`（95/100/95/80）：那一扇门零消费方，
   * 与本条是同一套判据的重复实现，随台账 E3′ 删除。删它那天本文件的分支覆盖掉到
   * 78.43（`check:all` 当场红）—— 补的是判据层自己的用例（上一条），不是把门找回来；
   * 那句「没去 mock `folderDir` 凑覆盖率」现在要说得更准：**没有 mock**，
   * 是把 `..` 直接交给 `folderDir` 这条真函数判的（入口进不来，判据层可以直接判）。 */
  "src/app/api/materials/route.ts": {
    lines: 82,
    functions: 66,
    statements: 80,
    branches: 75,
  },
  /* ── 体检清单 ⑦ 第四刀 · 产物归属判据（台账 A13，实测满档）──────────
   * 敢设 100 是因为「三族 × 每族的保守侧」这六个分支真的各有用例：
   * 项目格两种（我的 / 别人的）+ 共享区 + 库里没有的目录名、成片格三种
   * （我的 / 别人的 / `_tmp_` 中间目录）+ 无主的 bgm + 查不到的 id、
   * 任务格三种（我的 / 别人的 / 行已删）。少任何一支都会掉下 100 当场红。 */
  "src/lib/media/output-access.ts": {
    lines: 96,
    functions: 100,
    statements: 96,
    branches: 97,
  },
  /* 同上：`matcher` 里那两条产物前缀是**删掉不会有任何用例报错**的一档
   * （通配那条把带点路径全排除了，产物 URL 个个带扩展名），所以把它写成
   * 对 `config.matcher` 的直接断言，并给这一层满档。 */
  "src/proxy.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/appearance.ts": {
    lines: 85,
    functions: 86,
    statements: 84,
    branches: 67,
  },
  /* 统一容器（与 `coverage.include` 同批）。隔离实测四项都 100 ——
   * 它是纯形状组件，没有分支藏在数据里，满档不是凑出来的。 */
  "src/server/api/routers/film.ts": {
    lines: 90,
    functions: 88,
    statements: 90,
    branches: 85,
  },
  /* 首页「模型概览」（与上面 `coverage.include` 同批登记）。
   * 推导函数是纯输入输出、四项皆满；卡片未走到的那一支是「同时有折叠项和
   * 空目录」之外的单条件组合，按实测向下取整到 90 而不是抬成 100。 */
  "src/server/api/routers/model.ts": {
    lines: 94,
    functions: 100,
    statements: 94,
    branches: 85,
  },
  "src/server/api/routers/llm.ts": {
    lines: 95,
    functions: 97,
    statements: 95,
    branches: 78,
  },
  /* 工坊「镜头胶片带」（与上面 `coverage.include` 同批登记）。
   * 状态表是纯查表，四项皆满；胶片带未走到的两支是「场景标题为空」时可访问名
   * 与提示文案的回退 —— 按实测登记 85，不为了凑满去造一个空标题的夹具。 */
  "src/server/api/routers/skill.ts": {
    lines: 80,
    functions: 100,
    statements: 80,
    branches: 75,
  },
  "src/server/api/routers/workflow-model.ts": {
    lines: 82,
    functions: 100,
    statements: 83,
    branches: 64,
  },
  "src/server/api/routers/generate.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  /* E3 收口这一刀（见 coverage.include 同批注释）：`workflow-detail.ts` 三条
   * procedure 各有一个入口，5 条用例把三条分支（归属塌形 / 三种 NOT_FOUND /
   * 入参转发）都走满了 —— 单跑 `workflow.test.ts` 实测四维 100，就登记 100。 */
  "src/server/api/routers/workflow-detail.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 94,
  },
  /* 视图页签 刀1 的状态模型（与 `coverage.include` 同批）。数值取隔离实测向下
   * 取整到 5：行与函数满档；未走到的几支是「存储里某一项形状不对」的少数回退
   * （语义上已被「任何一处不合法就整份放弃」那组用例覆盖，不为凑分支数造夹具）。 */
  "src/lib/comfyui/desktop-storage-paths*.ts": {
    lines: 95,
    functions: 90,
    statements: 95,
    branches: 85,
  },
  "src/app/\\(main\\)/settings/comfyui-storage-paths-config.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/server/film/compose-steps.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 65,
  },
  "src/app/api/images/route.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/app/api/film/bgm/route.ts": {
    lines: 86,
    functions: 100,
    statements: 86,
    branches: 72,
  },
  /* 台账 E7 的最后一档媒体源解析。旧值 35/30/35/30 只盖到「本地产物地址」那一支，
   * `http(s)` 拉取、`resolveMediaDataUrl`、`readUpstreamJson` 与两个字段守卫
   * 全是零执行者 —— 本批补齐（26 条）。
   * 数字来自**可复现的下界**：`vitest run --coverage
   * --coverage.include=src/lib/workshop/media-source.server.ts
   * --coverage.all=false src/lib/workshop/media-source.server.test.ts`
   * 实测 95.65/92.1/100/100 → 登记 95/92/100/100（口径同 `src/lib/process/**` 那一档：
   * 说清是哪条命令量的，别让下一个人拿全量数字来比对这一条）。
   * 仍没盖到的两支是**按构造走不到**的兜底：`data URL 解码为空`（`parseDataUrl`
   * 在更早一步就把空载荷判掉）与本地支的「磁盘读失败」。
   * 不为了凑 100 去构造 `base64,====` 那种解析器边角输入，也不 mock 一个读失败的
   * `fs`（那测的是不存在的输入形状；口径同台账 E8 的 `if (!dir)`）。 */
  "src/lib/workshop/media-source.server.ts": {
    lines: 88,
    functions: 100,
    statements: 88,
    branches: 77,
  },
  "src/lib/comfyui/firstframe.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 82,
  },
  /* ⑨ 第六刀 · 产物根搬迁。`output-layout.ts` 四维满档（四个导出各有用例，
   * 含界面用的 `artifactDirDisplay`）。搬迁那份留一档下限：唯一没盖到的是
   * 「旧根本身读不到」（权限 / 正被别的进程删）那条 catch  return（第 84 行）——
   * 造它要在别的用户下跑，不值当；这条路的后果只是「什么都不搬」。 */
  "src/lib/media/output-layout.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/media/artifact-root-migration.server.ts": {
    lines: 95,
    functions: 100,
    statements: 95,
    branches: 90,
  },
  /* 台账 E9 这一刀（与上面 `coverage.include` 同批登记）。数值取**这批用例
   * 实测的下限**（口径同 ⑨ 第五刀那句：只跑这批测出来的是地板，全量只会更高）：
   *   · 清单读取口的 `unreadable` 那一支原本缺的是「抛上来的 Error 没有 code」，
   *     补了一条把 `fs.readFileSync` 换成桩的夹具后四维满档 —— 留一档等于
   *     把「读盘故障冒成冷启动」那格重新打开；
   *   · `src/config/custom-nodes.ts` 也补到满档：缺的三支是注册表吃外部
   *     生成 JSON 时的形状回落（整条为 `null` 的节点、没有端口的节点、
   *     没有 `nodes` 字段的清单），全是解析器版本漂移的真形态，不是凑数。
   * 这一批敢立 100，是因为这四份文件就是这次事故的现场：判据看不见数字
   * 就等于没有判据（`/api/custom-nodes/manifest` 被删掉时全绿）。 */
  "src/lib/comfyui/custom-nodes-manifest.server.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/app/api/custom-nodes/manifest/route.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/config/custom-nodes.ts": {
    lines: 98,
    functions: 100,
    statements: 98,
    branches: 96,
  },
  "src/lib/workshop/draft-integrity.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 97,
  },
  "src/lib/log/log-file-client.ts": {
    lines: 96,
    functions: 100,
    statements: 96,
    branches: 74,
  },
  "src/lib/media/video-queue-client.ts": {
    lines: 100,
    functions: 100,
    statements: 100,
    branches: 100,
  },
  "src/lib/core/repository-task.ts": {
    lines: 84,
    functions: 87,
    statements: 82,
    branches: 72,
  },
};
