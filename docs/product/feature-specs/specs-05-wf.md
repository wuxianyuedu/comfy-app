# 05. 工作流库（FR-WF）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.5 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> 链路流程以 `docs/guides/feature-workflow-library-flow.md` 为功能方向口径。

---

#### FR-WF-01 列表与本地磁盘扫描

- 状态：已上线
- 需求：库列表 = 已入库工作流 + 本地磁盘扫到未入库的「待载入」占位行。
- 行为与验收：待载入行的 id 由绝对路径 sha1 派生（`pendingId`），记住
  `sourcePath`；扫描根来自设置里的 ComfyUI 路径推导，不在库里另配一份。
- 视图页签（#6471 / #6551）：左栏顶部「全部 / 最近使用 / 收藏 / 未载入」四个互斥视图，选择本地持久化。
  「未载入」页签（#6551）把此前内联在「全部」树上方那块磁盘待载入项，提升为与最近使用 / 收藏**同级的独立页签**
  —— 计数徽标常驻顶部，比会滚出视野的块更可发现（仍满足 #5634「别让人以为本地工作流没了」）；点它只看未载入项，
  载入动作仍只挂右侧按钮（整行不可点，沿用既有约定），无未载入项时给空态文案。
- 存放位置提示（#3625）：工作流有**两个**落点 —— 原件在用户自己配的磁盘目录
  （`LOCAL_WORKFLOWS_PATH` / ComfyUI workflows 目录）、导入后的记录在
  `workflowTemplate` 表；列表顶部挂两枚「存放位置」徽标说清这件事（换机器时两样
  都要搬，只搬一样会变成「有记录没有原件」，见 FR-ST-05）。
- 工具栏层级（#5908）：来源 / 类型 / 模型筛选与排序同一行，排序方向收进同一枚
  浅底胶囊；导入相关动作在右侧独立分组，主按钮「导入工作流」保留描边，
  「管理模型」「漫剧工作流包」「导入自定义节点」降为幽灵档。列表头的存放位置
  行只报「共 N 个」，用途分堆由树的分组标题承担，完整明细留在悬浮说明里。
  **来源 / 类型是可多选下拉**（#6534，`ui/multi-select-menu`）：每项一个 checkbox + 计数徽标，
  默认全勾 = 显示全部、取消某项即隐藏该项、只显示勾选集合；模型标签仍是单选。
- 筛选口径（#4465 / #6534）：待载入项没有 taskType / 模型标签 —— 来源把它们计入
  `local`、类型只计入 `all`（不进具体分类）；**类型被收窄（没勾满三档）/ 来源没勾磁盘 /
  模型筛选激活时，待载入区块整块隐藏**（`filterPending`），列表与页签计数同一套约定。
  `filterWorkflows` / `filterPending` 的入参是**勾选集合**（`sources` / `types` 数组），
  全勾 = 该维不筛（等价旧「全部」）。
- 列表行就绪标记：绿 ✓ = **对外参数已配置**且**模型已配置**（已挂模型标签）两条件同时成立
  （`workflowListReadiness`）；缺模型时回落黄 ！，悬停提示写明「模型未配置：未挂模型标签，
  先在详情里挂一个模型标签」，两类都缺时一并列出；`usable` 为假仍是「无可执行内容」分支。
- 树分组标题：模式值为空（`taskType` 空 / 只有空白）的分组显示「未配置模式」（按来源 / 按用途
  两种布局同源，列表头用途分堆同一句文案），不再出现空标题的分组行。
- 落点：`src/server/api/routers/workflow-list.ts`、
  `src/lib/comfyui/local-workflows.ts`、`src/components/studio/workflow-library/workflow-list-readiness.ts`

#### FR-WF-02 三条导入路径

- 状态：已上线
- 需求：① 粘贴 JSON / 拖入文件；② 本地待载入项「⤓ 载入」；
  ③ 已有行编辑（改模式 / 标签 / paramMap）。
- 行为与验收：三条路径都落到 `workflowTemplate` 行；导入只认
  ComfyUI **RAW**（导出工作流格式），逐字落 `rawJson`，**不做格式互转**；
  API 格式（导出 API）明确不支持导入。
- 落点：`src/components/studio/workflow-library/hooks/use-workflow-import.ts`、
  `src/server/api/routers/workflow-mutations.ts`

#### FR-WF-03 只认 ComfyUI RAW 格式

- 状态：已上线
- 需求：库里承存的只有 RAW 原件；任何「猜格式 / 互转」的顺手转换都不做。
- 行为与验收：识别链是 `isRawWorkflowJson`；非 RAW 给可读的拒绝原因，
  不静默导入一份半成品。
- 落点：`src/lib/workflow/`（RAW 识别）、`workflow-mutations.ts`

#### FR-WF-04 详情页签

- 状态：已上线
- 需求：打开一条工作流的详情以页签组织，顺序即渲染顺序：
  **编辑对外参数**（默认）/ **IO 预览** / **画布**（原「实际使用」，#5351 改名）/
  **说明** / **对比** / **源文件**（页签集合以 `DETAIL_TABS` 为准；「参考图装载」
  按是否配置参考图槽位显隐）。App Mode 不再有独立页签（#5666）：引脚选择自动
  从 rawJson 的 `extra.linearData` 读取，来源徽标在「IO 预览」里显示。
  源文件入口只保留页签内嵌查看器（头部按钮 #5351 删除，
  「下载」仍在头部）。
  「工坊封装」页签 #5345 起删除：执行流程测试与「测试模型」视图的统一入口重复
  （废弃）；必填 / 可选与落点状态并入「编辑对外参数」的卡片头。
- 行为与验收：默认页签 = 编辑对外参数（画布引擎按懒分块下载，首次打开付一次）；
  「编辑对外参数 / 画布」共用同一常驻实例，切页签只切视图模式，
  表单值与运行态不丢。
- 头部「测试」：把这条工作流送到「测试模型」页并预选它（`wf::<id>`），按它声明的
  模式摆放。**本地就判得出的两条原因就地提示、不跳转**：没挂模型标签、没完成工坊
  封装 —— 这两种情况下测试页里选不到它，跳过去只是一次空跳；提示在详情页头部下方
  （样式与测试页横幅同源），可关闭、换一条工作流即清，按钮本身不置灰。挂好标签 /
  配完对外参数后再点照常跳转；「候选里没有它」仍是测试页判的第三条。
  判据与文案收在一处（`modelTestPrecheckForWorkflow`），详情侧与测试页的落位判据
  共用同一份，不各写一遍。
- 落点：`src/components/studio/workflow-library/workflow-library-detail-config.ts`
  （`DETAIL_TABS` / `DEFAULT_DETAIL_TAB`）、
  `src/components/studio/workflow-library/WorkflowLibraryDetailView.tsx`、
  `src/components/workshop/model-test-open-target.ts`

#### FR-WF-09 详情 IO 预览页签

- 状态：已上线
- 需求：工作流库主界面提供「IO 预览」页签，不打开工作流编辑器也能查看并调整
  已暴露参数的显隐 / 默认值 / 必填 / 显示名 / seed 行为（ISSUE #3632）。
- 行为与验收：显示源是 `workflow.detailFull` 富化后的 workflowIO，落库以模板
  原始 DB 列为底稿（富化字段不写回）；每次编辑即时经 `workflow.update` 的
  `workflowIO` 整列 PATCH 落库并失效 detail / detailFull 缓存；模式行与编辑器
  IO 预览同一形式（ISSUE #3800）：读工作流**真实** modes（不做 `[taskType]`
  兜底），页签右侧挂「选择模式」就地增删模式（落库走 `patchModes`），没配模式
  时与编辑器同句提示、不渲染参数表单；与编辑器 IO 预览共用
  `src/lib/workflow/workflow-io-edit.ts` 的变换规则。seed 口的「控件后行为」默认值
  会把工作流原件的 `control_after_generate`（折算为 fixed / increment / decrement /
  random）带过来：`resolveEntrySeedMode` 按「模式覆盖 → 作者显式 seedMode → 工作流
  `defaultSeedMode`」解析，IO 预览与实际使用表单、工作流库运行下发都能显示和带上；
  编辑器内「IO 编辑模式」的提示条位于顶栏下方、不叠在画布上。
  参数行右侧**常驻显示来源节点名**（`entry.nodeTitle`，弱化色、过长截断，截断后悬停看
  全文）：「必填 / 可选」徽标左侧那一格，同名的参数（如两行 `image`）不必再靠悬停区分；
  悬停提示仍是 `#节点ID · 节点标题 · 原始参数名`，节点标题为空时不留孤立的 `·`。
  该展示只在工作流库这两处打开（「IO 预览」与「编辑对外参数」的宿主卡片），
  画布节点 / CreatePanel 等复用同一行组件的场景保持原样。
- 落点：`src/components/studio/workflow-library/sections/WorkflowLibraryIoPanel.tsx`、
  `src/lib/workflow/workflow-io-edit.ts`、
  `src/components/studio/workflow-editor/WorkflowEditorCanvasOverlays.tsx`

#### FR-WF-05 工作流参数与 IO 编辑

- 状态：已上线
- 需求：可编辑工作流对外暴露的参数（paramMap）与输入 / 输出端口映射
  （workflowIO）。
- 行为与验收：参数编辑在「编辑对外参数」页签的画布上做（落点 ↔ 端口）；
  IO 映射含节点内建 IO；改动即时进 `workflowTemplate` 行。工作流**没有配置
  模式**时参数落点不能连线是正常口径（落点必须归属一个模式），页签画布上方
  给一句可操作的提示（到编辑器「编辑 IO」配置模式，#4550），不静默禁用；
  此时「对外参数 / 对外输出参数」两列**不渲染**（#5658）—— 落点无处归属，
  两列只是不能连线的空壳，配置模式后自动恢复；中间的工作流表单与提示照常显示。
  画布上三列节点**都不可拖动**（固定布局，拖了也不会有去处；不出现可拖动的指针
  与位移反馈）；画布本身的拖动平移与滚轮缩放保留，节点内的输入框、按钮、
  参数行改名 / 必填切换、端点拖线连接与点选删除不受影响。
  **尺寸来源只由工作流指定**（`paramMap.sizeSource.mode:<模式>`，词表 `SizeSource` =
  `first-frame` / `last-frame` / `reference-image`），模式契约不配置这一项：
  编辑对外参数页签上，可当尺寸来源的图片类卡片（首帧图片 / 尾帧图片 / 参考图）
  **卡片内部底部**各有一个尺寸来源开关：视频类模式措辞「作为视频尺寸」、生图类模式措辞
  「作为图片尺寸」（`sizeSourceToggleLabel(isVideoMode(mode))`）；打开即把该图设为该模式
  的尺寸来源（多图互斥，写 `from: "<图片口 id>"`），关闭则删除该模式声明。来源生效时**尺寸卡整卡置灰**（无效，不接受落点连线与恢复默认），
  卡内底部只读显示「使用首帧图尺寸」/「使用尾帧图尺寸」/「使用第一张参考图尺寸」，
  不再放开关；工坊与测试界面不再提供尺寸选择器，尺寸区只读
  展示该图的实际像素；提交不下发尺寸值，也不把「尺寸未连线」报成配置缺失。未声明时按
  原口径由外部尺寸值驱动 / 工作流图内默认值兜底，不做「有参考图线且没尺寸线就自动推断」
  的猜测。生效来源由 `sizeSourceForMode` 统一解析，封装状态派生、载荷组装、测试页只读
  展示、编辑对外参数尺寸卡全部读它；测试模型的尺寸区按来源口取真实图片
  （`reference-image` 取参考图首张、`first-frame` / `last-frame` 取对应输入值），只读
  展示「W × H（取自首帧图）」/「上传首帧图后自动显示生成尺寸」。
  参考图是**数组形态的同一个对外参数**（#4973）：编辑页里 `reference-image` 及带序号槽
  合在一张卡里，每个槽一行一颗端点；连上一条线后同卡自动冒出下一个参考图端点（上限 16），
  不必去模式契约页手动加口。新槽会写回该模式的契约（本机覆盖，按项目默认落差集），
  使运行期按契约 id 落点、按 `referenceImages` 数组下发；写回失败给可读出口，
  不静默变成「画了线但运行时不生效」。一张卡的 ↺ 撤销整组槽位。
  中间宿主卡片的参数行右侧常驻显示来源节点名（节点标题，弱化色、过长截断，排在类型
  标签左侧）—— 同名参数（如两行 `image`）不必再靠悬停区分；悬停提示保留。
- 落点（提示）：`src/components/studio/workflow-library/WorkflowCanvasNodePreview.tsx`。
- 落点：`src/lib/workflow/workflow-param-mapping.ts`、
  `src/lib/workflow/workflow-size-source.ts`、
  `src/lib/workflow/workflow-io-types.ts`、`io-exposure.ts`

#### FR-WF-06 磁盘跟踪（校验和重链 / diskDirty / diskMissing）

- 状态：已上线
- 需求：库与磁盘文件是「跟踪」关系：文件被重命名 / 移动能自动重链；
  内容变了提示同步；文件没了如实说。
- 行为与验收：按内容校验和自动重链重命名文件；`diskDirty` → 「↻ 同步」入口；
  `diskMissing` → 「文件已不存在」；三种态都不静默。
- 落点：`src/lib/comfyui/local-workflows.ts`、
  `src/server/api/routers/workflow-mutations.ts`（`resync`）

#### FR-WF-07 就地运行（画布页签，单一入口）

- 状态：已上线
- 需求：不跳画布，在库内直接运行选中工作流；入口 = 「画布」页签的 ▶ 生成
  （#5345 起「工坊封装」页签及其执行流程测试删除——与「测试模型」视图的统一
  入口重复），共用同一份运行态。
- 行为与验收：运行登记表在客户端（`workflow-run-store`，localStorage 写穿，
  上限 32 条运行 / 300 行日志）；运行日志有弹窗（`WorkflowRunLogModal`）。
  生成载荷按生效落点组装（原流程测试的「尺寸初值跟随图内默认」判据
  `workflowDefaultSizeSpec` 保留在 `workflow-io` 一侧）；seed 口的默认「控件后行为」
  取工作流原件的 `control_after_generate`，随表单显示并随运行下发。
- 落点：`src/lib/workflow/workflow-run-store.ts`、
  `src/components/studio/workflow-library/WorkflowRunLogModal.tsx`

#### FR-WF-08 模式与模型标签

- 状态：已上线
- 需求：工作流可按内容类别分栏（`modes` / `defaultMode`）；可打模型标签
  并可按标签筛选。模式清单以 `src/lib/workflow/workflow-types.ts` 的
  `ALL_WORKFLOW_TYPES` 为单一事实源：新增模式只在该表加一条（code / label /
  category / isGenerative，能力字段 `capabilities` 声明对外口、适配器输入与
  名字关键词），契约模式全集、对外口、远端适配器默认输入、旧工作流名字推断
  均从它派生，不再各写一份清单 / 正则 / switch。图像类新增「风格迁移 ST2I」
  （参考图提供画风、提示词描述内容，默认 1 张参考图）。
- 行为与验收：模式与标签落在 `workflowTemplate` 行与
  `workflowModelTag`（显式 m2m）；标签库是用户级全局（`workflowModel` router）。
  模型名可重命名（#4986）：标签库弹窗每行有可见的铅笔按钮（也支持双击 /
  Enter / F2），点它就地编辑、Enter 提交；改名按标签 id 更新，已绑定工作流
  不改引用、读侧立刻显示新名；新名与本人已有标签撞名报冲突，与他人同名放行。
  绑定唯一性（ISSUE #4102）：一条工作流只绑**一个**模型标签；同一
  「标签 × 模式」只能被一条工作流占用 —— 服务端 CONFLICT 拦截，报错点名
  已占用的工作流；同标签、模式不相交的多条工作流各绑各的，不冲突。
  标签库按「配置了几个模式」计数（不再显示「几个工作流」），悬停模式
  胶囊显示占用它的工作流名与本地/在线来源；「已落点 X/Y 个契约口」的计数
  随工坊封装页签删除（#5345），落点状态改由详情卡片列的连线与徽标表达。
  标签分两类（#5695）：**应用内置**（`src/lib/workflow/builtin-model-tags.json`
  注册表里的名称，随代码库发布）与**用户编辑**（本机数据库）。读列表时按用户
  补种缺失的内置标签（名称大小写不敏感判重，已有同名标签不插第二条）；列表
  返回 `builtIn` 与 `builtinEditable`。界面按「应用内置 / 用户编辑」分组，
  内置行带「内置」徽标；正式包不可改名 / 删除（服务端 rename / delete 同批拒绝），
  开发检出（#5848）可对内置标签改名 / 删除：改名原子换掉注册表名字并按 id
  更新数据库行（已绑定工作流的引用跟着迁），删除先移除注册表项再删行（外键
  cascade 解绑），写注册表失败时回滚；两步都只对开发检出开放，正式包大声拒绝。
  开发检出另多一枚「增加内置」入口，把当前名称原子写入注册表并补种；判据统一
  为 `builtinEditable`（有 `scripts/dev-launcher.mjs`），正式包入口隐藏。
- 落点：`src/server/api/routers/workflow-mutations.ts`、
  `src/server/api/routers/workflow-model.ts`、
  `src/lib/workflow/builtin-model-tags.ts`、
  `src/lib/workflow/builtin-model-tags.server.ts`、
  `src/components/studio/models/ModelTagManager.tsx`、
  `src/components/studio/workflow-library/sections/MetaEditor.tsx`
- 工作流库左栏树（#5869）：「按来源」布局的**磁盘 / 官方 / 云端**三大类恒定
  渲染，某类无数据时该类下显示「暂无工作流」空态，不再整类消失；一级分组头
  与二级用途分组头拉开视觉层次（一级带边框 + 更亮字 + 胶囊计数，二级轻量缩进）。
  官方工作流的身份由**版本库固件目录**（`src/lib/workflow/builtin-workflows/`）
  里的 id 判定，不是宽泛的 `origin=official`（本机另存出的 official 行不算固件）：
  开发检出把本地工作流「存为官方版」时整行内容原子写回固件目录、随版本库发布，
  改过的固件行也在保存时写回；正式包对固件行的 `update` / `delete` /
  `updateFromJson` / `convertToOfficial` 一律 `PRECONDITION_FAILED` 拒绝，
  不靠 UI 藏按钮（服务端闸门）。
  同名工作流（#5895）：列表项保持单行（名称 + 类型 + 状态徽标 + 来源），文件名 /
  修改时间 / 标识这三项低频信息移到点开后的详情头部显示，同名徽标仍在列表上提示
  有几份、tooltip 指向详情。对比页签对长文本
  widget（如 MarkdownNote 的整段正文）做**行级差异** —— 只列改动行与两行上下文、
  相同行折叠并提示省略数，短值仍是单行 `前 → 后`。

#### FR-WF-10 调试运行（只跑到指定输出）

- 状态：已上线
- 需求：工作流执行出错时，可在「画布」页签勾选部分输出节点，只执行这些
  输出及其依赖子图（comfy-cli v1.24.0 `--output-node-ids`，可重复指定），
  把大工作流拆成「只跑可疑输出分支」逐条二分定位故障。
- 行为与验收：勾选清单来自工作流的对外输出；子图内部条目按
  「宿主id:内部id」拼成 comfy-cli 展开后的节点 id（`cliOutputNodeId`）。
  不勾选 = 整图执行，行为与从前逐字一致。提交后任务日志可见
  「部分执行：只跑输出节点 …」与完整命令行；comfy-cli 回报
  `partial_execution_targets_ignored`（服务端忽略目标按全图执行）时，执行
  日志以 warn 落出。id 不存在或不是输出节点时，由 comfy-cli 提交前报
  `invalid_output_node_ids`。排查顺序（validate → 部分执行 → jobs 跟踪）
  见 `docs/guides/comfy-cli-debug.md`。
- 落点：`src/components/studio/workflow-library/WorkflowPreviewUsePanel.tsx`、
  `src/lib/comfyui/executor-cli.ts`、`src/lib/comfyui/executor-cli-stream.ts`、
  `src/lib/workflow/workflow-generate-input.ts`

#### FR-WF-11 磁盘工作流另存为官方 / 云端快照（复制语义）

- 状态：已上线（#5634 改语义）
- 需求：来源为「磁盘」的工作流（绑定磁盘文件、开发版）可另存为两种在线
  形态：**官方**（随应用预装、跟随仓库的固件，`origin=official`）或
  **云端**（存用户数据库，`origin=cloud`）。两者都是**复制语义**：本地行
  原地不动、继续跟踪磁盘文件，官方 / 云端只是同名快照；同一名字可以同时
  出现磁盘 + 官方 + 云端三行，供「对比」页签切换。
- 行为与验收：两颗快照入口统一命名「存为官方版」/「存为在线版」（从前叫
  「转为官方」/「推送到在线」，#5664），位置紧挨；两者共用同一套复制实现，
  且**仅开发构建可见**（正式分发包没有源码基线，controller 用 `NODE_ENV` 内联
  收口，与 `devTimeout` 同款）。详情面板还要求 `source === "disk"`。点击后按
  目标 origin 做同名在线行 **find-or-create**：
  - 无同名在线行 → 新建并逐字拷贝 rawJson / positions / paramMap /
    workflowIO / 模式 / 默认模式；模型标签不拷；
  - 已有同名在线行 → 走 #4377 同一套 remap（在线行落点 / IO 底稿尽量保留，
    消失端口摘线并上报），rawJson / positions / 模式以本地行为准。
    本地行的 `sourcePath` / `sourceMtime` / `sourceChecksum` **保持原样**，
    磁盘文件仍是已载入状态（不会落入 localPending）。内容以库中当前版本为准，
    **不重读磁盘文件**（避免覆盖编辑器里追加的分组 / 便签 / 布局）。对已是在线
    的行重复触发幂等（`converted: false`）；本地行没有 RAW 原件时 `BAD_REQUEST`。
- 落点：`src/server/api/routers/workflow-mutations.ts`（`convertToOnline` /
  `convertToOfficial`）、`src/lib/workflow/workflow-copy-to-online.server.ts`
  （复制语义唯一实现，与 `publishToOnline` 共用）、
  `src/components/studio/workflow-library/sections/DetailHeader.tsx`、
  `src/components/studio/workflow-library/hooks/use-workflow-actions.ts`

#### FR-WF-12 参考图装载预设（多参考图动态建链 / 扇出）

- 状态：已上线
- 需求：多参考图工作流（如 MiniMax H3 的 `image_0..image_4`）的参考图装载链
  （LoadImage → ResizeImageMaskNode → … → image_N）不必逐张工作流手工连线：
  每条装载链可存成**预设**，执行时按预设为每张参考图动态生成装载子图，
  并把同一张图扇出到它该到达的所有端口。
- 行为与验收：
  - 「参考图装载」页签（#4526 起独立成页签，原在「工坊封装」内）的参考图槽位行
    可配**装载预设**（缺省 = 裸 LoadImage 直连，即 #4355 行为）；
    绑定随模式存放，写回 `paramMap` 的 `referenceLoaders` 命名空间。
    「同一张图除主落点外再喂给的端口」（追加端口，扇出）已随 #4547 移除，
    由**参考图挂载节点**承担（见下）。
  - **参考图上限**（#4537）：页签内可按工作流配置「参考图上限」N（1~16，空 =
    跟随模式契约槽位数），存 `paramMap.referenceLoaders.maxReferences`（工作流级，
    跨模式生效）。生效后：工坊喂图超出 N 张时只有前 N 张参与装载（组载荷与装载
    计划同一份截断口径）；参考图装载页签与详情卡片列的参考图
    槽位收敛到前 N 个。不配置时行为与现状一致。
  - **参考图挂载节点**（#4534；多选修复 #4547）：工作流编辑器顶栏「参考图挂载」
    按钮进入编辑态（仅顶层视图），点击画布节点即标记 / 取消**多参考图挂载点**
    ——可标记**多个**节点，连点逐一累积，高亮与顶栏计数即时反映；标记写回
    `paramMap.referenceLoaders.mountNodeIds`（工作流级，先同步编辑器本地 paramMap
    再即时落库，点「保存」不会以旧名单覆盖回库）。装载计划
    按 `image_0..N` 命名规律（`images.image_0..4` / `images.image1..2` 等，数字
    后缀定序）把没有作者连线的参考图槽位按序自动接到挂载节点的这些口上——
    多参考图工作流的消费口不必逐口手连。
  - **挂载口的候选是全图的图片族连线口**（#4405 口径的存续面）：不要求作者
    先把端口勾选暴露进 workflowIO —— 多参考图工作流的消费口（如 MiniMax H3 的
    `images.image_0..4`）通常是未暴露的张量连线口。挂载口由详情载荷的
    `imageInputPorts`（从 rawJson 输入元数据现收）按挂载节点名单 +
    `image_0..N` 命名规律筛选，装载计划按对象解析 nodeId / name，
    不静默丢目标。
  - 预设库弹窗（参考图装载页签「管理预设」）可新建 / 编辑 / 删除预设：名称 +
    装载链（LoadImage 之后串哪些处理节点，节点类从 ComfyUI object_info 目录
    按关键词搜索追加）。控件值就地编辑，**有候选的控件出下拉**（#4404）：
    旧候选形状（首项数组）与新 V3 形状（候选在 options 键）都认；动态 COMBO
    （`COMFY_*COMBO*`）的候选 = `options[].key`，按选中项展开子输入（值以
    「父名.子名」点号键存进预设，换选即清旧值）；MATCHTYPE 等连线口不渲染
    部件框；选中项带连线型子输入时提示「生成时该端点回落裸装载」。
  - 执行期（comfy-cli 提交前）：计划命中的端点按预设实例化
    `LoadImage → 处理链 → 端口` 子图，文件名写入新 LoadImage；同文件多端点
    各自成链（扇出）；`widgets_values` 按 comfy-cli 转换器的配对口径摆位
    （连线口不占位、动态 COMBO 展开选中项的部件子输入），API 格式的动态
    COMBO 子输入以点号键随图提交（后端 `finalize_prefix` 的官方线格式）；
    MASK 目标首跳喂 LoadImage 的 MASK 口、MATCHTYPE 出口可当 MASK 出口
    （跟随链入类型）；目录不可用 / 类缺失 / 预设已删 / 选中项要连线的端点
    回落裸 LoadImage。
  - 已知边界：预设链为**线性串接**（覆盖 LoadImage → Resize → … → 端口的
    完整流程）；链内分支不在本版量程。绑定只作用于工坊生成链路（画布单图
    通道维持裸 LoadImage 行为）。
- 落点：`src/lib/comfyui/reference-loader-chain.ts`（执行期建链）、
  `src/lib/comfyui/reference-loader-catalog.ts`（object_info 归一）、
  `src/lib/comfyui/workflow-detail-raw.ts`（`collectGraphImageInputs`：全图图片族
  连线口候选，#4405）、
  `src/lib/workshop/reference-loader-preset*.ts`（预设存储）、
  `src/server/api/routers/reference-loader.ts`（路由）、
  `src/components/studio/workflow-library/reference-loader/`（预设库弹窗与绑定区）、
  `src/lib/workshop/reference-loader-plan.ts`（载荷计划构造）

#### FR-WF-13 工作流更新（在线从 JSON 更新；IO 连线保持与断线提示）

- 状态：已上线
- 需求：工作流支持更新。本地工作流已有「同步」（磁盘文件变更后重新导入）；
  在线工作流（粘贴 / API 导入、无磁盘文件）此前无法更新。无论本地还是在线，
  更新后作者编辑过的 IO 连线要**尽量保持**（不要一更新就全断），不能保持的
  要逐条提示哪里断了、提示重新配置。
- 行为与验收：
  - 在线工作流详情面板显示「更新」按钮 → 弹窗粘贴新版本的完整工作流 JSON
    （ComfyUI「导出 (工作流格式)」）→ 提交到 `workflow.updateFromJson`：
    rawJson 替换为新图；布局坐标保留（存活节点不跳位）。
  - **连线保持**：`paramMap` 的落点线 / 输出取值行、`workflowIO` 的逐口编辑，
    凡目标端口（ioKey）在新图里仍存在的**原样保留**；装载绑定只含预设 id
    （#4547 起追加端口已移除），不含图连线，整列原样透传；
    新图里已消失的端口，连线摘除并逐条上报（`broken` / `droppedIOKeys`）。
    作者显式断开的线（null）保持断开；子图内部端口不在判定量程（原样保留）。
  - **断线提示**：更新 / 同步完成后，界面逐条列出断开的连线
    （`[模式] 槽位 ⇢ 端口`）并提示到「编辑对外参数」页签重新配置。
  - 本地工作流的「同步」走同一套保持 / 断线报告；在线工作流的更新入口对
    本地工作流拒绝（提示用「同步」）；非法 JSON 拒绝（BAD_REQUEST）。
- 落点：`src/lib/workflow/workflow-update-remap.ts`（连线保持 / 断线报告纯模块）、
  `src/server/api/routers/workflow-mutations.ts`（`updateFromJson` / `resync`）、
  `src/components/studio/workflow-library/UpdateJsonModal.tsx`（更新弹窗）、
  `src/components/studio/workflow-library/hooks/use-workflow-update-from-json.ts`

#### FR-WF-14 工作流编辑器画布（节点参数值按 widget 槽展示）

- 状态：已上线
- 需求：工作流编辑器画布上，ComfyUI 节点的标量 / 枚举参数取值要像 ComfyUI
  原生 widget 一样有**独立的值槽背景**，且各行的值槽**左缘对齐**（不随标签
  长短漂移），让人一眼扫出一列参数值（ISSUE #4533）。
- 行为与验收：节点的 widget 参数行 = 左侧参数名 + 右侧值槽；值槽是深底、
  细描边、圆角的「凹陷井」，铺满标签列之后的整格，文字在槽内**左对齐**、
  超长省略（完整值悬停可见）；标签列固定占比，各行值槽共享同一起点 x；
  **已连线（含边界连线）的行不再渲染值槽 / textarea** —— 数值由连线传递，
  本地 `widgets_values` 只是过期的默认值，显示出来会误导（ISSUE #4548），
  该行退化为「标签 + 端点」的连接行；未连线的行保留值槽，STRING 多行参数
  维持既有的堆叠文本框形态。与子图节点（SubgraphWidgetRow）的值框同一套视觉。
- 落点：`src/components/studio/canvas/FlowNodeWidgetRows.tsx`（widget 行）、
  `src/components/studio/canvas/SubgraphWidgetRow.tsx`（子图行，既有形态基准）

#### FR-WF-15 详情「说明」页签（note 节点正文清单 + 翻译成中文）

- 状态：已上线
- 需求：不打开工作流编辑器就能在工作流库详情查看工作流内 note 节点的说明正文
  （ISSUE #4963）。note 说明常含模型用法、参数含义等关键信息，且可能是英文，
  需要在同一页签里翻译成中文，并可复用已翻译结果。
- 行为与验收：详情新增「说明」页签（默认不选中），列出该工作流所有 note 节点，
  每条展示「剥掉 `Note:` 前缀的标题 + 原文正文」；页签显示当前生效翻译模型
  （模型名 + 本地/远程），未配置时就地给出“去设置”指引。点「翻译成中文」用已配置的
  LLM 把正文译成中文，节点名 / 参数名 / 模型名等技术标识符原样保留；翻译成功后
  译文按原文 hash 随工作流行持久化（`noteTranslations`），后续打开可直接切换
  「原文 / 中文」查看，不再重复调 LLM。原文变更（hash 不匹配）时不展示旧译文，
  需重新翻译；翻译中给 loading，失败给带模型名的可读原因与重试出口，不静默吞；
  没有 note 时给空态。note 数据与已存译文来自 `workflow.detailFull`，翻译复用
  现有 `/api/llm` 链路（非流式返回模型元信息），不另起基础设施。
- 落点：`src/components/studio/workflow-library/sections/WorkflowNotesTab.tsx`、
  `src/components/studio/workflow-library/hooks/use-workflow-note-translation.ts`、
  `src/lib/workflow/workflow-note-translations.ts`（hash/解析/写回）、
  `src/lib/llm/prompts.ts`（翻译 system prompt）、
  `src/lib/llm/browser.ts`、`src/app/api/llm/route.ts`、
  `src/components/studio/workflow-library/workflow-library-detail-config.ts`（`DETAIL_TABS`）

#### FR-WF-16 App Mode 作为 IO 主配置（自动判定来源）

- 状态：已上线
- 需求（#5666）：工作流文件里的 ComfyUI App Mode 引脚选择
  （`extra.linearData`）是 IO 暴露面的**第一事实源**；没有这份选择时才回落到
  应用内勾选的 `workflowIO`。不再需要把工作流导出成副本、在原生前端勾选后再
  手动「读回」。
- 行为与验收：
  - 读取侧统一调 `resolveEffectiveWorkflowIO`：`linearData` 的 inputs / outputs
    任一非空 ⇒ 来源判为 **App Mode**，按节点图映射成暴露面（输入按 `inputs[]`
    判 widget / param，输出取首槽位名，ioKey 与编辑器 `toggleIO` 同拼法）；
    两者都空或字段缺失 ⇒ 来源判为**应用内配置**，原样使用 `workflowIO`。
  - 同名条目的显示名 / 必填 / seed / 模式默认值 / 排序等作者元数据从
    `workflowIO` 原样保留（不因自动映射丢失）；App Mode 决定暴露面 ⇒ 历史
    `modeOverrides.visible=false` 被摘掉，避免把 App Mode 选中的引脚又藏起来。
  - 「IO 预览」页签头部显示来源徽标（**App Mode 配置** / **应用内配置**）。
    App Mode 模式下不提供显隐眼睛与拖拽排序，保留显示名 / 必填 / 默认值 / seed
    等参数级编辑；空态按来源给对应说明。
  - 详情富化、`prepareWorkflowRun` 入队、`executor-finalize` 产物节点判定用同一份
    解析结果，不出现「预览按 App Mode、运行还按旧勾选」。
  - 详情不再有「App Mode 选引脚」页签；`exportForAppMode` / `appModeInfo` /
    `applyAppModeSelection` 与面板 / hook 一并删除，不再有手动导入链路。
  - 验收：导入一份已在 ComfyUI 里配过 App Mode 的工作流，不点任何「读回」，
    IO 预览即显示这些引脚并标「App Mode 配置」；删掉 `linearData` 后回落到应用内
    勾选并标「应用内配置」；作者改名 / 必填 / 模式默认值在两者间切换后仍保留。
- 落点：`src/lib/workflow/workflow-io-effective.ts`（来源解析唯一实现）、
  `src/lib/workflow/workflow-app-mode.ts`（linearData 纯映射）、
  `src/lib/comfyui/workflow-detail.ts`（详情富化）、
  `src/lib/workshop/workflow-run.server.ts`、`src/lib/comfyui/executor-finalize.ts`、
  `src/components/studio/workflow-library/hooks/use-workflow-library-detail.ts`、
  `src/components/studio/workflow-library/sections/WorkflowLibraryIoPanel.tsx`、
  `src/components/studio/workflow-library/workflow-library-detail-config.ts`（`DETAIL_TABS`）

#### FR-WF-18 在线 / 本地同名双轨与「存为在线版」

- 状态：已上线
- 需求：在线行 = 数据库里的稳定版、本地行 = 跟踪磁盘文件的开发版，两者允许同名；
  本地行验证可用后一键推送到同名在线稳定版（复制语义，本地行原地不动）。
- 行为与验收：
  - 唯一性由**应用层承**（`publishToOnline` 在 keyed mutex 内 find-or-create）：
    drizzle-kit 0.31 的 SQLite push 读不到索引 WHERE 子句，partial index 在其
    diff 里永不收敛，schema 不声明该索引；旧的全量唯一索引由 migration 0016
    （`DROP INDEX wt_user_name_uniq`）与启动自动同步收敛——`DROP INDEX` 已入
    自动应用白名单（#5358：删索引不丢用户数据）。
  - 双击重复导入的防重改由**内容校验和**承接：本地文件导入时同校验和的行已存在
    → 幂等返回既有行（#3934 的原目的不靠名字）。
  - 「存为在线版」（详情头部，仅本地行、仅开发构建）：目标是同名 **cloud** 行（官方行不参与，
    #5634）——存在 → 走 #4377 同一套 remap（在线行的落点 / IO 底稿尽量保留，
    消失端口摘线并上报），rawJson / positions 以本地行为准；不存在 → 新建在线行
    并逐字拷贝封装底稿（paramMap / workflowIO / 模式），模型标签不拷。
- 落点：`src/server/db/schema.ts`（partial index）、
  `src/lib/core/repository-workflow-template.ts`（findOnlineTwinForUser /
  findBySourceChecksum）、`src/server/api/routers/workflow-mutations.ts`
  （`publishToOnline` / 本地导入幂等分支）、详情头部按钮（`DetailHeader`）。

#### FR-WF-19 在线行一键转本地编辑副本

- 状态：已上线
- 需求：想修改在线稳定版的人，先把它落盘为 ComfyUI 用户工作流目录里的文件并建
  同名本地行（跟踪磁盘），在 ComfyUI 原生界面编辑后经「↻ 同步」取回，再
  「存为在线版」回写（#5338 的闭环末段）。
- 行为与验收：
  - 复制语义——在线行原地不动；新本地行逐字拷贝封装底稿
    （paramMap / workflowIO / 模式），模型标签不拷；同内容校验和的本地行已存在
    → 幂等改挂新文件。
  - 转本地前先检查本机同名磁盘行（sourcePath 非空，排除自身）；有冲突弹出差异窗口，
    展示任务类型 / 模式、对外参数、连线 / 输出、paramMap 关键配置、RAW 摘要差异；
    用户明确选择「覆盖 / 另存为新名 / 取消」，默认不覆盖、不无脑重复落盘（#5659）。
  - 服务端 `workflow.localConflicts` 返回同名本地行与差异；`exportForLocalEdit`
    的 `mode` 缺省 `block`，同名本地行返回 CONFLICT；`overwrite` 更新既有本地行，
    不创建第二条同名磁盘行；`rename` 生成不重复的新名（`name (n)`）。
  - 落盘文件沿用 ComfyAPP- 前缀命名；默认不覆盖；仅在用户明确选择「覆盖」时覆盖
    既有本地文件 / 行；同名在线行不参与本地冲突判定，不影响磁盘行。
- 落点：`src/server/api/routers/workflow-mutations.ts`（`localConflicts` /
  `exportForLocalEdit`）、`src/lib/workflow/workflow-local-diff.ts`、
  `src/lib/workflow/workflow-name-conflict.ts`、`LocalConflictDialog`、
  详情头部按钮（`DetailHeader`，仅在线行）。

#### FR-WF-20 同名工作流（磁盘 / 官方 / 云端）结构化差异对比（ISSUE #5339 / #5634）

- 状态：已上线（ISSUE #5339；#5634 扩展到三来源同名）。
- 需求：推送 / 另存前先看「这次会改什么」，主要场景是**同名工作流**在
  磁盘 / 官方 / 云端之间的差异。rawJson 逐字落库、不做执行期互转；对比读两份原件。
- 行为与验收：① 工作流详情「对比」页签返回当前行的全部同名其他**来源**版本
  （`variants`：磁盘 / 官方 / 云端；**排除同来源副本**——同名磁盘行有多条时
  也不列另一条磁盘，同源互比只会得到 0 差异，ISSUE #5682），横排成可点选的 chip；
  当前行是磁盘时默认对官方版，官方默认对云端，云端默认对官方（没有则依次回落，
  同来源不参与回落）；只剩同来源版本时 `variants` 为空、页面说明「同来源的副本不参与对比」；
  ② 按节点 id 聚合新增 / 删除 / 改动；每条都显示节点标题与类型（标题 / 类型变化
  给前后箭头），内部 id 退为次要信息；改动节点先给「改了哪些字段」摘要，再给
  widget 槽位值与连线元组差异；长文本用真正的行级 LCS（只列改动行 + 少量上下文，
  相同行折叠），成对改动行再叠词级差异标出具体改了哪个词（#6246）；
  ③ `pos` / `flags` / `last_node_id` / 子图 UUID / 数组顺序等编辑器噪声不进语义结果；
  ④ 大 JSON（数百节点）不卡——语义 diff 走服务端 O(n) Map 比对、只回稀疏结果，
  文件级 diff 只回 hunk 行（行数超 20k 标「过大未计算」），不把两份原件送过线；
  ⑤ 「文件差异（原始 JSON）」区给**左右分栏**：左「当前文件」、右「对比文件」，
  相同行两侧同显、删除只左、增加只右、成对改动两侧各一行；每个 hunk 标归属节点
  （标题 / `#id` / 类型）或顶层字段名，长行折叠、改动行叠词级高亮；行距按紧凑档
  （#6227 的统一 diff，#6246 改分栏 + 归属 + 词级高亮）；
  ⑥ 入口**只在「对比」页签**（对所有来源常驻可见）；头部那颗「对比」按钮已移除
  （#5664）—— 它唯一动作是切页签，与页签重复，还把两颗快照按钮隔开；
  ⑦ API 仍接受显式 `targetId` 供跨名对比，UI 不再要求手输 id；
  ⑧ **应用侧元数据一起比**（ISSUE 6931）：RAW 差异看不见作者配置，「对比」页签在
  三组 RAW 读数之外再给三组——「模式与默认模式」（`modes` 清单增删 / 顺序 / 默认模式
  变更）、「对外参数连线」（`paramMap` 的 `source` / `output` / `referenceLoaders` /
  `sizeSource` 键空间，逐 `模式 × 槽位`，**键缺失与值为 null 是两种读数**：没画 vs
  作者显式断开）、「参数配置」（`workflowIO` 条目整行：默认值 / 必填 / 控件后行为 /
  显示名 / 顺序等，`modeOverrides` 按模式扁平成「文生图 · 必填」这类读数；
  `classType` / `nodeTitle` / `options` 属富化派生面，不参与）。差异同样由服务端纯函数
  算成稀疏结果；「磁盘当前内容（未同步）」这一伪目标只比 RAW——连线 / 模式 / 参数配置
  住在库里，磁盘文件不携带（`reimportFromSource` 的 `paramMap` 恒为 null），页面直说
  该目标不参与元数据对比，不拿「无差异」骗人。
- 落点：`src/lib/workflow/workflow-json-diff.ts`（语义纯函数）、
  `src/lib/workflow/workflow-file-diff.ts`（文件级 unified diff + hunk 归属 +
  左右分栏行）、`src/lib/workflow/text-line-diff.ts`（行级 LCS + 词级差异）、
  `src/server/api/routers/workflow-detail.ts`（`diff` 只读 procedure，
  复用 `findOnlineTwinForUser` 判据）、`src/components/studio/workflow-library/`
  的 `hooks/use-workflow-diff.ts` + `sections/WorkflowDiffTab.tsx` +
  `sections/WorkflowFileDiffSplit.tsx` + `sections/WorkflowNodeChanges.tsx` +
  `sections/WorkflowMetaChanges.tsx`（元数据三组）与 `src/lib/workflow/workflow-meta-diff.ts`
  （元数据稀疏纯函数，读边界复用 `parseWorkflowParamMap` / `parseWorkflowIOMap` /
  `parseModesJson`）。
  语义投影仍不交给通用 JSON diff；文件级只在 pretty JSON 上算行差异（`diff` 包的
  `structuredPatch`），噪声字段不参与语义判定。

#### FR-WF-21 导入期高耗时参数预检（ISSUE #5148）

- 状态：已上线（ISSUE #5148）。
- 需求：MiniMax H3 文生图的 caption 扩写（TextGenerateV2）开着 thinking 时，单条出图从 ~1 分钟
  涨到 5~11 分钟且极易撞执行超时；用户不该等跑一小时才发现。导入时就把钉死的高耗时参数提示出来。
- 行为与验收：① 导入工作流（粘贴 JSON / 选文件 / 拖入 / 本地文件四条路径）时扫 RAW 与子图，
  按 `inputs[].widget.name` ↔ `widgets_values[]` 配对；② 命中 TextGenerateV2 的 `thinking` 真值
  或 `max_length >= 4096` 即在既有「导入提示：」黄条给一条中文警告；③ 纯函数扫描、不抛、不阻断导入；
  ④ 与 `zero-output-reason.ts` 的「thinking / max_length」口径一致。
- 落点：`src/lib/comfyui/workflow-param-risks.ts`（唯一纯函数 + 用例）、
  `src/lib/comfyui/import-source.ts` 的 `warnings.push`、既有 `useWorkflowImport.importWarn` 与
  `WorkflowImportPanel` 黄条。**不改** `COMFY_JOB_TIMEOUT_MS`（分档超时另见 ISSUE #5378）。

#### FR-WF-22 在线工作流数据随仓库走（ISSUE #5377）

- 状态：已上线（ISSUE #5377）。
- 需求：关键默认在线工作流的 RAW 与配置此前只存在本机被 gitignore 的 `db.sqlite` 里，
  thinking=false 这类性能修复随会话消失、别人检出拿不到。在线工作流要作为应用内内置工作流，
  其对外参数连线、模式清单、每模式默认值、多参考图端点数据都随仓库走。
- 行为与验收：① 一条或多条固件以 JSON 存在 `src/lib/workflow/builtin-workflows/`，编译期 import，
  随代码走；② 固件读边界 + 一致性校验为纯函数，判 RAW / 对外参数连线 / 模式 / 默认值齐全且
  caption 扩写 thinking 关闭；③ 工作流库首次读时按**稳定 id 补缺**：缺的才插，用户已改的名字
  / 连线 / 默认值一律不动；④ 四类数据本就住在 `paramMap` / `workflowIO` 两列，整行固件带走即覆盖，
  不另造 schema；⑤ 固件预留 `timeoutMs` 字段（分档超时见 ISSUE #5378）。
- 落点：`src/lib/workflow/builtin-workflows/registry.ts`（唯一读边界与校验）、
  `ensure.server.ts`（服务端一致性门 + 补种入口）、`WorkflowTemplateRepository.ensureBuiltIns`
  （`onConflictDoNothing` 幂等）、`workflow.list` 读路径。产品口径沿用「工作流库唯一来源」，
  不恢复旧的通用内置模板。

#### FR-WF-23 按工作流独立配置执行超时（ISSUE #5378）

- 状态：已上线（ISSUE #5378）。
- 需求：全局 10min 执行超时对 MiniMax H3 这类 caption 扩写偏紧；单一全局值意味着为一条工作流
  放宽会连带所有模型。超时要能按工作流独立配置，且在线工作流的配置随仓库走。
- 行为与验收：① 优先级 **仓库固件 > 行内 `paramMap.timeoutMs` > 全局 `COMFY_JOB_TIMEOUT_MS`**，
  固件值优先保证改仓库 JSON 即对已存在的老行生效（#5377 的「只补缺不覆盖」仍成立）；
  ② 入队时（tRPC 生成 / 工坊成片编排）解析一次写进 `task.params.timeoutMs`，执行链不再回查模板；
  ③ 正数有限毫秒才生效，0 / 负数 / NaN / Infinity / 字符串一律回退 10min；
  ④ `--timeout` = 任务值/1000 秒（四舍五入），WS 看门狗 = 无活动窗口（任务值，进度事件续期），
  comfy-cli 看门狗 = `retry-policy` 的绝对上限；首帧等候同样按无活动窗口续期并受绝对上限约束，
  不再使用固定墙钟；⑤ 用户侧 UI 编辑见 FR-WF-24。
- 落点：`src/lib/workflow/workflow-timeout.ts`（唯一解析纯函数）、`builtin-workflows/registry.ts`
  的 `builtinTimeoutMsForId`、`generate.ts` 与 `workflow-run.server.ts` 的入队写值、
  `executor-dispatch.ts` / `executor-cli.ts` / `executor-ws.ts` / `firstframe.ts` 的按任务取值，
  `retry-policy.ts` 的 `firstFrameWaitFor` 派生。`LOCAL_TASK_TIMEOUT_MS`（UI 30min 安全阀）不动。

#### FR-WF-24 开发版就地覆盖在线工作流超时（ISSUE #5386）

- 状态：已上线（ISSUE #5386）。
- 需求：正式版的用户侧配置跟仓库走（#5377/#5378）；开发版需要在工作流详情里临时改超时并写回本机库，
  不必为试一个值去改仓库固件 JSON 并提交。
- 行为与验收：① 仅 `NODE_ENV=development` 提供入口，正式构建（含桌包）不渲染、不可写；
  ② 详情头部显示「超时 Nmin / 固件默认」胶囊，点开输入正整数分钟提交，写进本机库
  `paramMap.timeoutMs`，整列透传（保留对外参数连线 / 模式默认值 / 多参考图端点）；
  ③ 开发版优先级变为**行内 > 固件 > 全局**，非法值回落到固件 / 全局；正式版优先级不变（固件 > 行内 > 全局）；
  ④ 入队解析一次写入 `task.params.timeoutMs`，执行链仍按任务取值、不回查模板；不改 DB schema、
  不新增 tRPC 字段；⑤ 按硬规则 31 附真实运行截图（明暗两态）回帖到诉求单。
- 落点：`src/lib/workflow/workflow-timeout.ts` 的 `nodeEnv` 注入位与 dev 分支、
  `use-workflow-library-detail.ts` 的 `devTimeout`（复用 `patchParamMap`）、`DetailHeader.tsx`
  的 dev-only 胶囊与弹层、`WorkflowLibraryDetailView.tsx` 透传。

#### FR-WF-25 工作流启用 / 停用开关（ISSUE #5676）

- 状态：已上线（#5676）。
- 需求：给工作流加启用开关；关闭后该工作流**无法使用**，**其他界面也无法选用**。
- 行为与验收：① `workflowTemplate.enabled` 布尔列，默认 `true`（存量行迁移后自动启用）；
  ② 详情头部 `<Switch>` 切换，`setEnabled` 只翻这一列，不碰 RAW / 连线 / 模式 / 磁盘文件；
  ③ **统一出口在服务端 `workflow.list`** —— 默认只返启用行，工作流库管理页显式
  `includeDisabled: true` 才看得到停用行并重新开启（仿 `skill.list` 的 `includeInactive`）；
  ④ 绕过 list 的按 id 直接执行（generate / 工坊运行 / 角色库 / 系列生成）由
  `hasExecutableWorkflow` 一次收口：停用行返回 false、报前置条件失败；
  ⑤ 行下发 `enabled`，`deriveFormatFlags` 的 `usable` 合成按「启用且 RAW 有内容」，
  停用行即使带 `usable=true` 也不复活；⑥ 历史任务按已落库 id 取详情，不受开关影响。
- 落点：`src/server/db/schema.ts`（`workflowTemplate.enabled`）、`drizzle/0018_*.sql`、
  `src/server/api/routers/workflow-list.ts`（默认过滤 + `includeDisabled`）、
  `workflow-mutations.ts`（`setEnabled`）、`src/lib/comfyui/execution-shape.ts`（执行硬闸）、
  `sections/DetailHeader.tsx`（开关 + 已停用徽标）。

#### FR-WF-26 工作流库多选与批量操作（#5733）

- 状态：已上线
- 需求：工作流库支持多选（行勾选 / 批量模式点行），可「全选当前筛选」与「清空」；
  批量动作覆盖：启用 / 停用、删除、补模型标签、下载可读清单、导出 JSON 清单。
- 行为与验收：① 选择集在筛选 / 滚动后保持，全选只作用于当前筛选结果；
  ② 批量删除先二次确认，并明确只删库记录、不删磁盘原件；逐条汇总成功 / 失败，
  失败项不当作已删；③ 批量打标签为「并入」原标签，不覆盖；④ 下载 / 导出清单
  含名称、用途、来源、启用态、模型标签与 id；⑤ 批量动作进行中按钮禁用；
  ⑥ 网格视图与列表树同口径 —— 卡片渲染勾选框（批量模式点卡片 = 勾选）、收藏 / 置顶控件、
  状态徽标（可执行 / 封装完备度 / 同步）与本地化标签（用途 / 来源中文名，不输出原始码）。
- 落点：`src/components/studio/workflow-library/hooks/use-workflow-batch.ts`、
  `src/components/studio/workflow-library/WorkflowBatchBar.tsx`、
  `src/components/studio/workflow-library/WorkflowListItem.tsx`、
  `src/components/studio/workflow-library/WorkflowGridView.tsx`、
  `src/components/studio/workflow-library/WorkflowRowParts.tsx`、
  `src/components/studio/workflow-library/WorkflowLibraryList.tsx`

#### FR-WF-27 工作流历史版本与还原（ISSUE #6355）

- 状态：已上线（ISSUE #6355）。
- 需求：磁盘工作流点「同步」= 用磁盘最新内容**单向覆盖**库里的那一份（在线工作流
  「从 JSON 更新」同理），覆盖之后上一版没有任何地方留着 —— 用户在 ComfyUI 里改坏了
  文件、或同步完才发现新版本跑不通时没有回头路。要求：覆盖前自动留底，并且能还原回
  之前的版本。
- 行为与验收：
  1. **覆盖前留一份**：`workflow.resync` 与 `workflow.updateFromJson` 在写库之前把
     「即将被顶掉的那一版」存进 `workflowTemplateVersion`（RAW 原件逐字 + `positions`
     - `paramMap` + `workflowIO` + `sourceChecksum` + `sourceMtime` + `taskType`），
       `reason` 记下是哪个动作顶掉它的（`resync` / `update-json` / `restore`）；
       快照与主表写入在**同一个事务**里，不留「新版进去了、旧版没留住」的半态。
       没有 RAW 原件的行不留快照（顶掉它不丢任何东西，也不占上限名额）。
  2. **上限与裁剪**：每条工作流最多 20 份（`WORKFLOW_VERSION_LIMIT`），**写入时**裁剪，
     库体积不随使用时长膨胀。
  3. **详情「历史版本」页签**：逐条列出「同步前的版本 · N 个节点 · 3 小时前」，给「还原」
     与「删掉这一版」两个动作；没有历史版本时给空态说明「什么动作会产生版本」，
     不笼统说「没有」。
  4. **还原 = 整行还回去**：RAW、布局坐标、对外参数连线、对外 IO 编辑、校验和与 mtime
     一并回填（只回 RAW 会让连线指向已不存在的端口，也会让界面挂一个假的「磁盘有更新」
     标记）；还原**之前**先把当前版存成一份 `reason=restore` 的快照，所以还原本身可撤销。
  5. **边界**：删历史版本不动工作流本身；删工作流带着它的历史一起走（FK cascade）；
     版本读 / 还原 / 删除按 `userId` 鉴权，别人的版本读不到也还不了。
- 落点：`src/server/db/schema-workflow.ts`（`workflowTemplateVersion`）、
  `drizzle/0021_workflow_template_version.sql`、
  `src/lib/core/repository-workflow-template-version.ts`（快照 / 裁剪 / 清单）、
  `src/lib/workflow/workflow-version.ts`（词表 / 上限 / 摘要纯逻辑）、
  `src/server/api/routers/workflow-mutations.ts`（两处覆盖前快照）、
  `src/server/api/routers/workflow-versions.ts`（`versions` / `restoreVersion` /
  `deleteVersion`）、`src/components/studio/workflow-library/hooks/use-workflow-versions.ts`、
  `src/components/studio/workflow-library/sections/WorkflowVersionsTab.tsx`

#### FR-WF-17 漫剧推荐工作流包（分析 + 显式推荐目录）

- 状态：已上线（只读分析、工作流库「导入」面板入口、显式可下载推荐目录、local_check 与一键设为项目默认）。
- 需求：首次使用门槛降低——不恢复内置模板、不改工作流库唯一来源的前提下，对用户**自己导入**的
  RAW JSON 给出导入前提示；同时提供一份**显式可下载**的推荐包目录（图像 / 视频 / 对口型 / TTS），
  让全新安装也能知道该装什么，而不是把模板偷偷种成内置固件。
- 行为与验收：① 识别 T2V / I2V / FLF2V 三种模式（`meta.mode` 优先，节点名兜底）；
  ② 按模式点名最小必需节点，缺件逐条列出，不静默放过；③ 列出 checkpoint / LoRA / 模型依赖
  供人确认，**不自动下载**；④ 脏 JSON 按「无法判定」返回，不让一个坏文件打断整批扫描；
  ⑤ 推荐目录每个包都标许可证、显存、模型总大小与必需节点，并给 `local_check`
  （`runnable` / `missing_nodes` / `missing_models` / 显存 / 磁盘 / 安装指引），按
  comfy-mcp 同口径保守判定（探针不可用不冒充通过）；⑥ 用户点「下载并导入」后才落工作流库，
  可选同一步写入项目默认工作流；⑦ run.start 缺省取项目默认（图像 / 视频 / 对口型 / TTS），
  缺图类或视频类、或 id 指向已删除 / 停用 / 他人工作流时在写 run 前抛可行动错误，列出缺类与
  选择入口，不再跑到中段才失败；TTS 工作流同样按「入参 → run 现值 → 项目默认」解析并随 run 落库，
  建片时落到逐镜 `ttsWorkflowId` / `ttsParams`（音色取角色 `voiceId`），自主成片因此默认有配音。
- 落点：`src/lib/workshop/anime-workflow-pack.ts` + 同目录用例；
  `src/server/api/routers/workflow-anime.ts`、`src/server/api/routers/project.ts`（项目默认读写）、
  `src/server/agent/run-start-workflows.ts` 与 `src/server/workshop/run-start-workflows.ts`（启动前校验）、
  `src/components/studio/project-canvas/ProjectWorkflowDefaultsSection.tsx`、工作流库面板；
  扫描沿用 `scanLocalWorkflowRoots`，落库沿用既有工作流导入口（工作流库唯一来源）。
