# 06. 生成与任务（FR-GN）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.6 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-GN-01 统一生成入口

- 状态：已上线
- 需求：所有生成（画布 / 工坊 / 就地运行）走同一个入口：写 task 行 + 入队。
- 行为与验收：入口只有一个（`generate.generate`）；调用方不自己拼
  `<rev>:<path>` 逐条 rev-parse（取证走 `merged-side-loss-git` 层，
  回归见 `tests/merged-side-loss-git.test.ts` 末组）。
- 落点：`src/server/api/routers/generate.ts`

#### FR-GN-02 任务状态机

- 状态：已上线
- 需求：任务五态：`QUEUED` → `RUNNING` → `SUCCEEDED` / `FAILED` /
  `CANCELLED`；终态集合只有一个出处。
- 行为与验收：`TERMINAL_TASK_STATUSES` 是终态判据单一出处；服务端 SQL 侧
  派生与客户端同源（`repository-task.ts` 的 `TERMINAL_STATES`）；
  取消是终态（不是「即将消失的中间态」）。
- 落点：`src/lib/task-state.ts`、`src/lib/core/repository-task.ts`

#### FR-GN-03 SSE 进度与执行日志

- 状态：已上线
- 需求：任务进度与执行日志实时到端；日志含节点级进度；生图进行中的进度
  除百分比外可读步数、已用、预估剩余与速度。
- 行为与验收：`GET /api/tasks/:id/stream` 是唯一进度通道；断线不猜状态
  （重连后以服务端真值为准）；远端通道的进度靠轮询（响应式不同，
  不冒充 SSE）。进度明细（采样步数、已用时长、预估剩余、平均速度）在
  项目画布节点、工坊测试面板与队列「跑动中」卡展示 —— 数据取结构化
  progress 帧（value/max）与开始时刻，算不出的项不显示、不编数。
  执行日志弹窗（队列 / 历史 / 工作流库 / 测试模型大屏共用 `TaskLogTimeline`）
  与画布执行日志面板（`GlobalStepLogPanel`）的筛选栏支持关键词搜索：大小写
  不敏感匹配正文与来源，与级别筛选 AND 组合、级别计数随搜索收窄，正文命中
  `<mark>` 高亮，无匹配时显示「没有匹配的日志」空态并可一键清空搜索与级别筛选。
- 落点：`src/app/api/tasks/[id]/stream/route.ts`、
  `src/components/studio/logs/TaskLogTimeline.tsx`、`LogSearchInput.tsx`、
  `log-search.ts`、`src/components/studio/project-canvas/GlobalStepLogPanel.tsx`

#### FR-GN-04 任务取消

- 状态：已上线
- 需求：在跑 / 排队任务可取消；取消后状态回 `CANCELLED`，素材侧提示
  「已取消，可重新生成」。
- 行为与验收：取消经 `task.cancel`；取消后不留在「假在跑」态
  （reaper 对账兜底，见 FR-QE-04）。
- 落点：`src/server/api/routers/task.ts`

#### FR-GN-05 历史列表

- 状态：已上线
- 需求：任务历史分页 / 按日分组 / 筛选 / 排序。
- 行为与验收：分页一页 100 条（`PAGE_SIZE`）；排序 newest / oldest **下推服务端**
  （`task.list` 的 `order`，#5701）：按最近活动时刻
  `COALESCE(finishedAt, claimedAt, createdAt)` 排序，分页 cursor（skip）与 ORDER BY
  在同一顺序上推进，前端不再对已加载行二次排序；切排序会换查询键从第一页重拉，
  旧任务不会在加载下一页时突然插到前面。日期分组使用同一活动时刻列。
  列表在「历史」视图，不占独立路由。行级动作含「详情」（打开任务详情弹窗）
  与「复制去重投」：后者把该次提交的**全部参数**折成 JSON 复制到剪贴板
  （ISSUE #4769）——载荷形状 `{ mode, inputs }`（模式码 + 模式契约口 → 值），
  与详情弹窗的「工坊参数」表同一套派生；粘贴侧是测试模型的 JSON 输入模式
  （FR-LM-07）。缩略图点开走统一查看器：图片进图片查看器（原尺寸 / 缩放 / 拖拽），
  视频进视频查看器（原生控件播放 / 进度 / 音量 / 全屏，标题带尺寸与时长，可缩放 / 拖拽平移）；
  「详情」是独立按钮，点图不再弹任务详情。
  行级动作还有「重试」（#4841 起为**带参预填**，防误触）：点击不再直接复投，
  而是取详情 + 模式契约、按 `buildModelTestRetryPayload` 折成载荷
  （`{ mode, inputs, sourceTaskId, workflowId? }`），工作区带到「测试模型」页——
  按任务模式切模式页签、契约口值预填进统一输入表单、等工作流清单 settle 后
  补选同款工作流；用户确认后点「生成」才真正重跑。预填是表单值的**兜底层**：
  换模型不丢（重试换模型再跑是常态），用户改任意输入 / 贴 JSON / 选文件即退场。
  原直复投端点（`task.retry`）随唯一的消费方（历史页直调）一并退役。卡片相对时间、排序与日期分组一律按**最近活动时刻**（finishedAt → claimedAt → createdAt），不再停在提交时刻。历史只查终态任务，**不做定时轮询**（#5700）：↻ 刷新与窗口聚焦只重置当前筛选到第一页（1 个请求，不重取已加载的 N 页），切页签 / 重连不自动重取；历史页也不注册模拟进度定时器（没有 RUNNING 任务）。状态筛选下推服务端（按该状态取行与 cursor），角标仍取终态全集计数；「计数有、当前页没有」时空态保留「继续加载」入口，不再卡死（ISSUE #5076）。卡片封面右上角显示**产物数量**（#5702）：多产物「N 张」、视频「N 个」，单产物不显示；`outputCount` 来自列表已装载的 `task.images` 行数，不新增请求。终态卡片另显示**生成耗时**（ISSUE #5115）：
  `claimedAt → finishedAt`，旧行无 `claimedAt` 时退 `createdAt`（含排队时间，角标
  `title` 如实说明），未完 / 中断不显示空盒子；派生与格式与详情弹窗、队列页共用
  同一出口，读数为 `42s` / `2m17s` / `1h02m`。
  显示偏好（#5415）：卡片网格的「每行」是一条 **1–4 的滑动条**（档位点标出四档，
  当前值由滑块位置表达），旁边一枚「自动」chip（按窗口宽度：≥1024 两列、否则一列），
  默认自动。固定档按「能放下几张最小卡」收敛（单卡最小 250px + 间距 12px，故 4 列需约
  ≥1036px；历史页 `wide` 容器内宽约 1136 能放下 4 列），而不是与容器无关的固定断点。
  另有「悬停显示错误与按钮（实验）」开关：开启后错误条与底部动作排默认**不占位**，
  悬停或键盘聚焦到该卡时才以不透明面板浮出；内容全程留在 DOM 与无障碍树里，
  键盘聚焦走 focus-within 同样能唤出。触屏设备没有 hover，动作区常驻卡内。
  历史列表的几何与交互（用户反馈）：文档列改用不封顶宽度档（`width="full"`，保留左右内边距），
  宽屏 4 列时网格吃满可用宽度，不再被 `wide` 的 1200px 封顶在两侧留白（#5604）。
  虚拟行高估计按悬停档取实测值——常规档 242px、悬停档 151px；旧值 210px 在 4 列悬停档
  每行多算 59px，累积成组尾空块（#5605）。状态筛选 / 显示偏好那一行独立 `sticky top-0`，
  负边距把不透明背景铺到左右内边距，滚动时不被卡片从缝里穿过（#5606）。
  关键词 / 项目 / 媒体 / 日期筛选（#5706）：关键词搜提示词、工作流名与模型标签名
  （大小写不敏感，`%` / `_` 按字面匹配，不当 LIKE 通配符），日期范围按**最近活动时刻**
  取本机零点（今天 / 近 7 天 / 近 30 天），可与状态任意组合；四个条件全部下推服务端并
  贯穿分页（媒体类型按应用层判据在服务端迭代补页），不是只筛已加载页。筛选行与状态
  chip 同处吸顶容器，每个条件可单独改、一键「清除筛选」清空全部，空结果给同一出口。
  媒体筛选下的总数是 SQL 口径、不含媒体判据，界面退回「已加载」口径而不拿一个对不上的
  总数充数。
  悬停显示错误与按钮时不再撑高卡片：错误条 + 动作排收进绝对定位面板，悬停 / 键盘聚焦时
  以不透明背景盖住下方格子，卡片本体高度固定 151px；两档共用同一份 JSX（#5607）。
  展开面板的层级与拼接（用户反馈：面板被下一行挡住、上下圆角直角割裂）：提层落在
  **虚拟行 div** 上（`hover:z-base` / `focus-within:z-base`，卡片自身的 z-index 困在
  `transform` 造出的行内层叠上下文里，跨不过兄弟行）；卡片 hover 时去掉底部圆角与底边框，
  面板补左右/下三边边框、`-inset-x-px` 对齐、背景跟随 `group-hover:bg-subtle`，上下拼成
  一张连续的圆角卡片，中间由动作区自带的 `border-t` 分隔。
  卡片元数据（用户反馈）：有参考图的任务（含单图生视频 / 图生图）把参考图铺在**提示词上方**，
  最多三张、多余的折叠成 `+N`，每张走同一个可放大查看器；提示词框定高从 h-24 压到 **h-16**
  （仍块内滚动 + 全文弹窗），腾出的位置给参考图。尺寸与视频时长作为一行短标签直接可读
  （`1:1 · 1MP` / `1920×1080` / `6s` / `150 帧`），缺哪项就不显示哪项，不臆造。
  三项派生收在 `src/lib/history/task-card-meta.ts`，`task.list` 与详情弹窗共用同一份；
  `duration` 是秒数，`frames` 有 fps 才换算成秒，否则如实报帧数。视频任务的口径再补一层
  （#5615）：单图生视频的输入图落在 `params.firstFrame`，历史卡片把首 / 尾帧也算参考图
  （详情弹窗的参考图口保持原语义）；尺寸认 `size` / `video_size` / `image_size` 及
  `{width,height}` 对象，时长认 `durationSec` / `durationMs` / `videoDuration` / `seconds`
  及同名 workflowInputs。读不到仍不臆造。
  多选与批量（#5704）：卡片左上角原生勾选框；工具条提供「选择已加载 / 选择当前
  筛选结果 / 清除选择」。批量动作删除任务记录与对应产物目录（磁盘文件会移除；
  确认弹窗明确告知不可恢复，默认焦点落在取消）、加入资产库、
  复制参数（一次写 JSON 数组到剪贴板）、打开输出目录；选择集合按任务 id 跨页保持，
  刷新不丢。结果条汇总成功数与失败项（逐条点名），失败项保持选中可直接重试；
  勾选框与批量按钮均为原生可聚焦控件，键盘可完成选择与操作。
  详情产物网格的「下载 / 下载视频」链接默认透明，键盘 `focus-visible` /
  卡片内 `focus-within` 时立即可见并带焦点框；触屏 / 无 hover 环境默认可见
  （#5703）。
  视频卡片默认**静态封面**（#5705）：不自动播放、不循环，虚拟列表视口外的
  视频不会解码；点开统一查看器后由用户主动播放。减少动态效果用户同样不需要
  额外停止入口。
- 落点：`src/components/studio/history/HistoryList.tsx`、
  `src/components/studio/history/hooks/use-history-list.ts`、
  `src/components/studio/history/HistoryTaskCard.tsx`、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`、
  `src/components/studio/history/HistoryDetailModal.tsx`、
  `src/components/studio/history/history-detail-derive.ts`（`buildReprintPayload` /
  `buildModelTestRetryPayload`）、`src/lib/history/task-card-meta.ts`（参考图 / 尺寸 / 时长派生）、
  `src/server/api/routers/task.ts`（`task.list` 随行返回三项元数据）、
  `src/components/workshop/hooks/use-model-test.ts`（`applyReprintPrefill` +
  预填兜底层）、`src/app/workspace/page.tsx`（一次性载荷过页签栈）

#### FR-GN-06 任务详情弹窗

- 状态：已上线（#4841 起回归**纯查看**）
- 需求：任务详情在历史列表内的弹窗查看（产物网格 + 参数表 +
  comfy-cli 原始输出 + 打开目录）。
- 行为与验收：详情是弹窗不是独立路由（「在这里点开就显示详情」）；
  产物行带 `localPath` / `mediaType` / seed / 宽高，每张产物都可点开查看
  （图片进图片查看器看大图，视频进应用内统一视频查看器，可缩放 / 拖拽平移）；
  `raw-cli` 是 comfy-cli 完整原始输出（排障用，不加工）；
  打开目录走 FR-OP-05 的闸门（`setting.revealPath`，不依赖协议助手）。
  参数按来源分块：**工坊参数**按该任务模式的生效契约口枚举（配置里删掉的口
  不再显示，值从本次提交的 params / workflowInputs 解析）；**工作流参数**以
  当前工作流 IO 的**全量输入端口**为行（与 IO 预览同一份拆分），本次有提交
  值就覆盖、没有就显示 IO 默认值并标注「默认值」，展示名取 IO 作者标签
  （如 `replace` 口显示为 `prompt`，原始 pin 名留在悬停提示里）。IO 源必须是
  `workflow.detailFull` 的富化结果（ISSUE #5118）：轻量 `workflow.detail` 只给
  落库的原始勾选列、label 为空，历史会退回 `replace` / `aspect_ratio` 这类 pin 名，
  且没提交值的端口整行缺失；切到富化 IO 后名称与 IO 预览逐字一致、全量端口都在。
  工作流已删 / 详情未回时如实回落 pin 名，不编。头部另显示与卡片同口径的
  **生成耗时**（ISSUE #5115）。提示词这类
  长文案行定高 + 纵向滚动，完整文案始终在 DOM 里。
  弹窗内**没有编辑性入口**（#4841）：评分 / 收藏行与「放大 / 局部重绘」面板
  已撤走（分别见 FR-QA-08 / FR-QA-09；带修改的重跑入口现位于镜头编辑器
  「局部重绘与放大」分区），重试走任务卡（FR-GN-05 的带参预填）。
- 落点：`src/components/studio/history/HistoryDetailModal.tsx`、
  `src/components/studio/history/history-detail-derive.ts`

#### FR-GN-07 任务删除与工作流快照下载

- 状态：已上线
- 需求：任务可删除（限流）；可下载该任务当时的工作流快照。
- 行为与验收：删除是限流 mutation（防误触连点）；快照来自任务的
  `workflowSnapshot`（执行时固化，不随后续库编辑变）。
- 落点：`src/server/api/routers/task.ts`（`delete` / `workflow`）
