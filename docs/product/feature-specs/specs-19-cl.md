# 19. 角色库（FR-CL）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.19 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-CL-01 角色库视图（描述 + 特征标签 + 立绘网格）

- 状态：已上线（#5009；#5931 收敛工具行层级与图标档）
- 需求：跨项目的二次元角色档案池，供动漫制作选角——侧栏「角色库」进入；
  竖版立绘网格 + 状态徽标（待生成 / 生成中 / 已就绪 / 失败）+ 关键词搜索
  （名字 / 原型 / 描述）+ 按特征标签筛选（多选取交集，标签带命中数角标）。
- 行为与验收：① 侧栏「角色库」可点开，页头显示「角色库」，出厂为切走保留
  （切走不关）；② 关键词 / 标签 / 状态三维过滤可组合，结果实时收窄；
  ③ 空库给出「先预置角色」的引导与动作按钮，不是白屏；④ 卡片上**所有特征标签尽量完整展示**
  （自动换行，不再只露前几枚加 `+N`），原型 / 职业与名字同行，长名字不把职业挤掉；
  ⑤ 卡片可勾选，勾选后的集合作为批量生图目标；选择模式提供「全选当前筛选 /
  反选 / 清空」与「已选 N / 当前 M」计数，Shift 点击按当前结果范围加选；
  选择集跨筛选 / 滚动保留，全选与反选只作用于当前筛选结果（#5815）。
  ⑥ 网格按 60 个一页分页，首屏只渲染当前页；筛选 / 搜索后回到第一页，
  分页条显示「第 X / Y 页 · 每页 60 个 · 共 N 个角色」（#5814）。
  ⑦ 工具行只留「批量生图」一枚实心主操作；质量打分 / 新建角色 / 预置角色降为
  ghost（文字链级），同步进度作为生成期状态出口保留 outline；全屏行内图标统一
  16px，空态 / 占位保持基元 32px（#5931）。
  ⑧ 新建角色弹窗走两步：第一步只问用途（主角 / 配角 / 场景用）与风格方向，
  第二步才是名字 / 原型 / 性别 / 详细描述（原型按用途预填、描述示例按方向变）；
  编辑角色没有第一步，直接给全字段（#6107）。
- 落点：`src/components/studio/characters/CharacterLibrary.tsx`（视图）、
  `src/components/studio/characters/hooks/use-character-library.ts`（逻辑层）、
  `src/components/studio/panels/NavItems.tsx` + `WorkspaceViewStack.tsx` + `LazyViews.tsx`（导航 / 渲染）

#### FR-CL-02 角色档案与特征标签自动提取

- 状态：已上线（#5009）
- 需求：每个角色一条档案——名字、原型 / 职业、性别、详细描述（外形 / 发色发型 /
  瞳色 / 服饰 / 配饰 / 性格 / 能力 / 背景）；**特征标签从描述自动提取**
  （发色 / 发型 / 瞳色 / 种族属性 / 服饰 / 配饰 / 性格 / 原型 / 题材维度），
  描述更新后标签同步重提。
- 行为与验收：① 提取是确定性规则（受控词表 + 发色 / 瞳色生成式匹配），
  同一描述反复提取结果一致，不依赖 LLM 可用性；② 单角色标签去重、封顶 16 枚；
  ③ 手工创建 / 编辑角色时服务端重提标签，调用方不必传；④ 提不出的描述不编造标签。
- 落点：`src/lib/character/tag-extract.ts`（提取器，纯函数）、
  `src/server/api/routers/character-library.ts`（`create` / `update` 调用点）、
  `src/server/db/schema-character.ts`（`characterProfile` 表）

#### FR-CL-03 预置角色批量入库（组合式生成器）

- 状态：已上线（#5009）
- 需求：内置组合式角色生成器（原型 × 外貌 × 服饰 × 性格 × 能力 × 背景的受控
  词表 + 带种子的确定性随机），一次预置 100~1000 个描述详尽、名字唯一的角色。
- 行为与验收：① 同一种子重跑结果逐字一致（可复现、可测试）；② 库内 (用户, 名字)
  唯一——同种子重复点击幂等跳过，不翻倍；③ 库容量上限 2000，超出拒绝并提示；
  ④ 预置角色 `source = seed`，与手工创建区分。
- 落点：`src/lib/character/roster-seed.ts`（生成器，纯函数）、
  `src/server/api/routers/character-library.ts`（`characterLibrary.seed`）、
  `src/components/studio/characters/CharacterSeedDialog.tsx`（弹窗）

#### FR-CL-04 批量生图（工作流库工作流）与生成对账

- 状态：已上线（#5009 / #5098）
- 需求：接工作流库（如 minimax_h3_image），对全部待生成（或点名的）角色逐个
  入队生图任务；产物复制进角色库自有目录；生成状态可追踪，失败不阻断其余角色；
  生成中的角色可在卡片或详情里单条取消。
- 行为与验收：① 入参封装与工坊批量同一条链（`prepareWorkflowRun` +
  `buildWorkflowRunParams`），提示词由角色描述折算（`buildPortraitPrompts`）；
  ② 自动模式只取 draft / failed，已就绪角色仅显式点名时重跑（新候选不覆盖旧图）；
  同一角色可用**同一模型或不同模型重复生成**多次：每次在弹窗重新选工作流并对
  指定 / 勾选的 ids 入队，新候选不覆盖旧图；③ 对账（`syncGeneration`）按任务终态
  回写：SUCCEEDED → 产物复制进内容寻址对象库
  `generated/objects/sha256/<前两位>/<完整 sha256>`、立绘入候选
  （最新在前）、状态 ready；FAILED / CANCELLED / 任务丢失 → 状态 failed（保留原立绘）；
  ④ 界面在存在生成中角色时每 5 秒自动对账，也可手动触发；⑤ **负面提示词两套**：
  工作流接负向口时走负向词表；不接负向口（如 minimax_h3_image）时不传负向，改把
  「除角色服饰上的装饰文字以外，其他地方不要出现文字 / 字幕 / 标题 / 人名 / 水印 /
  签名」以正向表述拼在正向提示词末尾，避免机械折成「无文字」误禁服饰装饰字。
  能力判据是作者是否把 `negative` 契约口连到工作流端口，不新增模型元数据；
  ⑥ 单条取消只对「生成中且带 taskId」的角色开放：点一次打 `cancelTask` 并立刻
  `syncGeneration` 对账（不等下一轮轮询），连点只发一次；列表带出当前 taskId 供入口判可用，
  失败给可见提示。
- 落点：`src/server/api/routers/character-library.ts`（`enqueueGeneration` / `syncGeneration` /
  `list` 带出 taskId）、`src/lib/character/portrait-prompt.ts`（提示词）、
  `src/lib/character/character-store.ts`（落盘）、
  `src/lib/core/repository-character-profile.ts`（状态机回写）、
  `src/components/studio/characters/CharacterGenerateDialog.tsx`（弹窗）、
  `src/components/studio/characters/hooks/use-character-cancel.ts`（单条取消）、
  `src/components/studio/characters/CharacterCard.tsx` + `CharacterDetailModal.tsx`（入口）

#### FR-CL-05 角色详情：候选历史与勾选删除（#5068）

- 状态：已上线
- 需求：每个角色图片的详情能看到该角色对应的**所有历史**生成记录，且生成内容可勾选删除。
- 行为与验收：① 详情列出全部候选立绘（最多 12 张，与落库上限一致），点选一张即显示其对应任务的
  模型名 / 工作流 / 状态 / 时刻 / 提示词摘要 / 错误，并可在历史列表里切换查看；查不到任务的历史项跳过，不报错；
  ② 候选可多选并「删除选中」，服务端只删命中的候选，若删掉当前展示图则把剩余第一张提升为新的主立绘，
  磁盘文件只删该角色目录内的对应文件（防路径穿越），不影响来源任务；③ 删除有非阻塞确认，成功后刷新详情与列表。
- 落点：`src/server/api/routers/character-library.ts`（`history` / `deletePortraits`）、
  `src/lib/character/character-store.ts`（单张安全删除）、
  `src/components/studio/characters/CharacterDetailModal.tsx`、`hooks/use-character-library.ts`
