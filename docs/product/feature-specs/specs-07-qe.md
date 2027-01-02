# 07. 队列与执行（FR-QE）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.7 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-QE-01 队列监视视图

- 状态：已上线
- 需求：独立「队列」视图看在跑与排队的任务。
- 行为与验收：与 ComfyUI 内部队列对账展示（不另造一份假队列）；
  切走再切回保留滚动与筛选。
  左栏有「用途 / 模式 / 模型」候选树（ISSUE #5019：与测试模型页同一份
  候选装配 `useModelTestTree`，含布局切换）——选中一片叶子即按那个模型
  过滤跑动中 / 排队中 / 最近结果三段列表（位次保持真实队列序），再点同一片
  取消筛选，筛选态有明示与清除入口。列表逐条带**模型徽标**（来自工作流上挂
  的模型标签），当前在队列中的是哪些模型一眼可见。排队 / 最近行可**就地展开
  看输入参数**（展开才拉 `task.detail`，经 `queue-task-params` 纯派生成
  中文标签键值行；内部键剔除、长值截断）。
  任务列表按服务端游标分页；offset 游标不随队列增删自动重取已加载页，只在翻页与
  手动整表刷新时取数，手动刷新从第一页重建，避免队首变化造成跳行或重复。
  「全部 / 进行中 / 已结束」走服务端状态筛选，
  搜索覆盖已加载任务的工作流名、提示词、模型、编号与错误，并明示匹配数；
  未加载范围不会被搜索伪装成空结果。顶部四格来自全局统计，今日完成 / 失败按
  `finishedAt` 归属本地当天；**点「今日完成 / 今日失败」卡同时进入「仅今日」
  时间范围**（列表查询带今日 0 点起的 `dateFrom`，与统计同一口径），顶部出现
  可清除的「仅看今日」条件；再点同一张卡 / 清除条件 / 点其它状态 chip 都会退出
  今日范围。今日无结果时写「今日没有跑完的任务」并给「查看全部时间」出口；排队位次来自完整提交顺序，不按当前页子集重编号，
  快照未命中时显示「排队中」。手动刷新同时重读任务、全局统计与 ComfyUI 真值，
  顶部显示三者最近一次成功同步时刻；任一来源失败时保留上一次成功快照、明确提示
  「不代表实时队尾」并给成功 / 失败反馈，不把部分回包冒充完整同步；ComfyUI 的
  过期回包只丢弃、不更新同步时刻，主动刷新不得把被后续请求取代的旧回包报成成功。终态行展示实际耗时；
  窄屏下动作组换行，分页与筛选状态保留在当前视图内。
  验收：`queue-monitor-config.test.ts`、`use-queue-monitor.test.ts`、
  `QueueMonitor.test.tsx` 与 `task.test.ts` 覆盖分页合并、状态参数、完成时间、
  完整队列位次、空位次降级和三源刷新。
  顶部操作区还有生图**暂停 / 恢复**（播放 / 暂停图标随状态切换，暂停后当前任务
  跑完即不再领生图任务，状态落库重启不丢；暂停期间排队任务行写一条「生图已暂停」等待提示，侧栏「队列」行
  也显示「暂停」角标——卡住这件事在任务行与页签上都要看得见，ISSUE #5143）与**取消全部**（危险色按钮 + 二次
  确认，一键取消当前用户所有非终态任务，含正在生成的那一条；他人任务与终态
  任务不动，部分失败如实报数）。顶部四张统计卡（运行中 / 排队中 / 今日完成 / 失败）一律取**服务端按状态分组的全量计数**，不受列表 `take` 上限截断，与「还有 N 个在排队」的操作条 / 横幅同一口径；列表仍限量展示，挤满排队行时统计卡不得偏小（ISSUE #5073）。跑动中卡片可展开「统一输入 / 请求信息」：统一输入与测试模型页同源（完整可读），请求面板复用同款读数组件显示提交时落库的本地任务输入；模型适配器翻译后的上游请求是实时预览、未随任务落库，面板如实标注不编造（ISSUE #5075）。展开区同时给出生成进度条、就地执行日志与请求返回读数，不另跳弹窗才能看（ISSUE #5093）。排队行可**提前执行**：行上「提前」按钮把该条挪到队首，只改排序值、不改提交时刻；运行中 / 终态没有该动作，行在这期间被领走时如实回报「已开跑无法调整」，不假装成功。
- 落点：`src/components/studio/queue/QueueMonitor.tsx`、
  `src/components/studio/queue/QueueMonitorView.tsx`、
  `src/components/studio/queue/hooks/use-queue-monitor.ts`（查询与动作编排）、
  `src/components/studio/queue/hooks/use-queue-model-tree.ts`（左树与过滤）、
  `src/components/studio/queue/queue-monitor-config.ts`（纯派生）、
  `src/components/studio/queue/queue-task-params.ts`（参数派生）、
  `src/server/api/routers/task.ts`（全局统计与队列位次）
  `src/components/studio/queue/queue-task-params.ts`（参数派生）、
  `src/server/api/routers/task.ts`（`reorder`）、
  `src/lib/core/repository-task-impl.ts`（领取顺序）

#### FR-QE-02 执行器 inline / host 两档

- 状态：已上线（桌包默认 host，inline 显式回退）
- 需求：ComfyUI 执行可分两档：inline（应用进程内调度）与 host（独立宿主进程）；
  桌包（`standalone-runtime.mjs`）默认 host，显式 `COMFY_EXECUTOR=inline`（或空串）
  回退；dev 入口默认 inline，显式 `COMFY_EXECUTOR=host` 开启。
- 行为与验收：开关只认进程环境变量（桌包含壳进程继承的环境变量；载荷无 `.env`）；
  不设开关时桌包走 host、dev 走 inline；派发循环只有一个实现
  （`executor-dispatch.ts`），不存在两条 pull；host 侧宿主是
  `scripts/executor-host.mjs`，由 `scripts/launcher-core/executor-host-supervisor.mjs`
  监督——宿主退出即按退避重启并写重启读数，新宿主 boot 后按 promptId 向 ComfyUI
  接管在飞 `RUNNING` 任务（成功恢复产物、失败落终态、仍在跑保持 RUNNING 逐拍复核），
  不降级回 inline；`pnpm check:executor-host-stability` 按三态出勤形状读最近 N 天
  宿主启动与 host 片任务收口（默认 3 天；0 出勤 / 1 缺勤 / 2 未校验）。
- 落点：`src/lib/comfyui/executor-mode.ts`、
  `src/lib/comfyui/executor-dispatch.ts`、`scripts/executor-host.mjs`、
  `scripts/launcher-core/executor-host-supervisor.mjs`、
  `scripts/gates/check-executor-host-stability.mjs`、`docs/guide-executor-host.md`

#### FR-QE-03 任务归属

- 状态：已上线
- 需求：任务记录由谁执行（`claimedBy` ∈ `inline` / `host`）与何时认领。
- 行为与验收：NULL 归 inline（判决在 `executor-mode.ts` 单点）；
  归属可见（排障时能回答「这条任务谁在跑」）。
- 落点：`src/server/db/schema.ts`（`task.claimedBy` / `claimedAt`）、
  `src/lib/comfyui/executor-mode.ts`

#### FR-QE-04 陈旧任务回收（reaper）

- 状态：已上线
- 需求：卡死的任务被回收：`QUEUED` 超 30s 无 promptId → `FAILED`；
  `RUNNING` 拿 ComfyUI `/history` + `/queue` 对账定终态。
- 行为与验收：inline 侧（`src/instrumentation.ts`）与 host 侧
  （`scripts/executor-host.mjs`）各一处显式启动，加载零副作用；
  死信规则只收「没有任何宿主片会领」的行；回收幂等（跳过安全，下轮重跑）。
- 落点：`src/lib/comfyui/reaper.ts`、`src/lib/comfyui/lifecycle-*.ts`
