# 18. 资产库（FR-AL）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.18 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-AL-01 资产库视图（公共 / 项目 + 目录树分类 + 大小滑块）

- 状态：已上线（#4868；#4943 起分类导航由左侧目录树承担；#5914 起大小滑块回到工具栏）
- 需求：跨项目沉淀生成结果的统一入口——侧栏「资产」进入；公共 / 项目两档归属、
  八个分类（参考素材 / 场景 / 分镜 / 风格 / 角色 / 特效 / 文档 / 音乐，目录树的固定根）、
  方形缩略图网格、工具栏右侧的大小滑块（大图 2 列 / 标准 4 列 / 小图 6 列，选择本地记忆）。
- 行为与验收：① 侧栏「资产」可点开（原占位项转正），页头显示「资产库」；
  ② 归属（公共 / 项目两档，无「全部」）/ 分类（树根）/ 目录（树节点，含其后代）/
  关键词过滤生效，树角标计数随过滤口径变化；
  ③ 滑块拖到不同档位，网格列宽随之变化且刷新后保持（localStorage）；
  ± 按钮与标签同义：放大 → 大图档、缩小 → 小图档，到端档时对侧按钮禁用（#5923）；
  ④ 空库 / 分类为空给出可操作空态（#5810）：标题按当前分类如实描述（不把
  「这个分类还没有资产」冒充全局空库）；公共 / 项目两档都提供「上传文件」，
  支持点选与拖拽图片，先由上传弹窗选择归属（公共 / 项目 → 所属项目）、分类与
  子目录再提交；次按钮「去历史页挑结果」保留。
  ⑤ 内容区用**不封顶**档（`width="full"`，#5002）：左侧目录树贴齐页面内容区左边距
  （只留统一容器的 `px-*`），不得被 1200px 居中窄栏推到中间、在宽屏留大片空白。
  ⑥ 图片缩略图点开进图片查看器；视频缩略图点开进应用内统一视频查看器
  （原生控件播放 / 进度 / 音量 / 全屏，标题带尺寸与时长，可缩放 / 拖拽平移，Esc 关闭）。
  ⑦ 身份类长文本（卡片「分类 · 子目录」、目录树的分类名与目录名）被截断时悬停出全文
  （`TruncatedText`，不用原生 `title`）；本屏行内图标统一 16px，空态图标保持基元 32px（#5929）。
  ⑧ 批量动作（多选移动 / 删除，#5811 / #6060 / #6061）沿用既定口径：**串行逐条**（桌面壳
  SQLite 单写者，不 N 条并发、无并发上限问题）+ **逐条点名失败**（id + 名称 + 原因）+
  **结果条**（成功数 + 失败明细，`AssetBatchReport`）+ **在飞期间不能重复提交**
  （`ConfirmDialog` `pending` + `useReentrancyLock` 单飞，批量删除 `removingMany`）。
  批量删除 `ConfirmDialog` 传 `pending`、在飞 `onConfirm` no-op；失败项不当作已删；
  未来若补服务端 `asset.batchUpdateSubdir` / `asset.batchDelete`（事务 + 逐条成败回报）
  再切换，但不破坏上述对外语义。
  ⑨ 项目档隔离与必需项目：项目档的列表 / 目录树 / 重命名必须带
  `projectId`，缺省即 `BAD_REQUEST`，不退化成跨项目全集；目录树查询、空目录声明键与
  重命名都按项目隔离，未选项目时显示「请先选择所属项目」空态；项目下拉列出全部
  非本地来源项目（不截断到侧栏 8 条，）；子目录路径统一规范化预校验（每段非空、
  不能是 `.` / `..`、不含控制字符、单段 ≤60、总长 ≤120，）。
  ⑩ 分页与刷新：列表每次取 120 条、累计上限 600 条，
  工具栏显示已载数量、网格底部「加载更多」，切换筛选 / 项目 / 搜索词即重置分页；
  列表搜索与树角标同用防抖后的关键词；刷新失败保留上一页数据并给可重试错误条，
  不闪空态；切换归属 / 项目时清理已不在当前视图的选择。
  ⑪ 卡片触屏可发现性：整卡是真实详情按钮，左上角独立勾选框只切选择不打开
  详情；操作按钮与目录行尾操作在无 hover 设备 / 触屏常驻可见，目录选中区另有一行
  「重命名」「删除空目录」文本入口。
- 落点：`src/components/studio/assets/AssetLibrary.tsx`（视图）、
  `src/components/studio/assets/hooks/use-asset-library.ts`（逻辑层）、
  `src/components/studio/assets/AssetFolderTree.tsx` + `hooks/use-asset-folders.ts`（目录树，见 FR-AL-05）、
  `src/components/studio/panels/NavItems.tsx`（导航转正）、
  `src/components/studio/canvas/WorkspaceViewStack.tsx` + `LazyViews.tsx`（渲染分支）

#### FR-AL-02 历史「加入资产库」

- 状态：已上线（#4868）
- 需求：历史任务卡一键把生成结果沉淀为资产；弹窗内选归属（公共 / 项目）→
  项目档选项目 → 选分类 → 可选子目录。
- 行为与验收：① 终态任务卡出现「加入资产库」按钮，点击弹窗；
  ② 项目档未选项目时不能提交；③ 入库把该任务**每张产物各存一条资产**，
  产物文件写入内容寻址对象库（CAS，`/api/generated/objects/sha256/<前两位>/<完整 sha256>`；删除原任务不影响资产，同内容只落一份对象）；
  ④ 部分产物入库失败时如实回报「成功 n 条、跳过 m 条」，不是静默全成；
  ⑤ 查重 → 入 CAS → 插行在同一写事务内：重复点击只落一行一份逻辑引用，插行失败时库行回滚、不删除共享 CAS 对象（物理清理由显式维护性 GC 负责）。
  ⑥ MCP 同源可达（ISSUE 7038）：`workshop_add_to_asset_library({ sessionId, shotId, category?, scope?, subdir? })`
  走同一 `asset.createFromTask` 把镜头已生成图入库；`workshop_list_assets` 回界面资产库同一张表，
  支持范围 / 分类 / 媒体类型 / 项目 / 关键词筛选。
- 落点：`src/components/studio/history/HistoryTaskCard.tsx`（按钮）、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`（弹窗）、
  `src/server/api/routers/asset.ts`（`asset.createFromTask`）、
  `src/server/api/workshop-catalog-executor.ts`、`src/server/mcp/workshop-catalog-tools.ts`、
  `src/lib/media/asset-store.ts`（产物复制）

#### FR-AL-03 完整生成参数快照

- 状态：已上线（#4868）
- 需求：每个图片 / 视频资产随行保存**完整生成参数**（提交参数、模型、提示词、
  负向词、工作流名），保证任何时候都能按原样重新生成。
- 行为与验收：① 入库时把 `task.params` 原样快照进 `asset.params`；
  ② 资产详情弹窗把快照折成可读参数表（已知键译名、未知键保底原样）；
  ③ 「复制参数 JSON」把同一份快照送进剪贴板（与历史「复制去重投」同语义）；
  ④ 无参数的资产（如手工上传）如实显示「缺生成参数」，不编造；
  ⑤ 详情左侧预览与资产卡同口径：图片点开进图片查看器，视频点开进应用内
  统一视频查看器（原生控件播放 / 进度 / 音量 / 全屏，可缩放 / 拖拽平移）。
  ⑥ 参数快照里的内部键（如 `sourceKey`）不算生成参数：手工上传只有内部键时列表
  `hasParams` 为 false、详情判「缺生成参数」。
  ⑦ 当前工作流对不上或缺少必要参数时不承诺可复现：参数面板与详情徽标改为
  「暂不可直接复现」，重生成区不再消失而给出不可重生成原因块（可复制参数 JSON 手动
  重配或去「测试模型」页重选工作流）；读取重生成计划失败时错误态带「重试」。
- 落点：`src/server/api/routers/asset.ts`（`asset.detail`）、
  `src/components/studio/assets/AssetDetailModal.tsx`、
  `src/components/studio/assets/asset-categories.ts`（`deriveAssetParamRows`）、
  `src/lib/media/asset-params.ts`（内部键过滤与参数派生）

#### FR-AL-04 按参数一键重生成与资产手工上传

- 状态：已上线
- 需求：资产库的两条补录 / 复用入口 —— 把一份资产按它随行保存的参数快照送回测试模型
  预填再生成；以及把本机图片文件直接上传成一份资产（支持公共档与项目档）。
- 行为与验收：① 空态与工具栏的「上传文件」支持点选与拖拽图片，选中文件后由归属弹窗
  选择公共 / 项目（项目档必选所属项目）、分类与子目录，确认后写入所选归属与目录；
  用户当前筛选在公共 / 项目两档都可上传（`AssetUploadDialog`）；
  ② 上传只收图片、上限 20 MB、按来源键幂等（`asset.createFromUpload`，
  `src/server/api/routers/asset-procedures-create.ts`），项目档按所选 `projectId` 隔离；
  ③ 无参数快照的资产（如手工上传）详情如实显示「缺生成参数」，不编造、也不渲染
  重生成区；
  ④ 有生成参数的资产详情提供「按参数重新生成」区：逐字段展示「快照里的值 → 将要使用的值」
  （工作流、提示词、负向词、尺寸、种子等）；工作流已不存在或端口改名 / 未连线时，
  对应字段标缺失 / 接不上并复用服务端入队同一条未匹配读数（
  `buildEncapsulatedInputs` + `describeUnmatchedInputs`）；参考图不进静默预填、单独提示重选；
  ⑤ 「用此参数生成」与「换种子再出一张」把服务端 `asset.regeneratePlan` 折好的预填载荷
  交给「测试模型」既有预填通道（同款工作流预选 + 统一输入预填），换种子只替换种子值；
  预填提醒（工作流缺失 / 未匹配字段）在测试模型页就地展示；新任务经该通道生成的参数
  与资产快照一致（入库 → 详情点生成 → 封装/入队参数断言）；
  ⑥ 上传失败反馈：失败项不关闭弹窗，弹窗列出失败文件与原因（最多前三条）
  并提供「重试失败项（N 个）」，成功项照常入库；子目录非法时就地报错并禁用提交；
  拖拽区只接收图片，非图片给明确提示；
  ⑦ 加入资产库弹窗只在带 `taskIds` 或 `candidates` 时也能打开，批量模式同样校验
  项目与子目录、不豁免项目归属校验；
  ⑧ 不可直接重生成时的原因说明、徽标与重试见 FR-AL-03 ⑦。
- 落点：`src/components/studio/assets/AssetLibrary.tsx`、
  `src/components/studio/assets/AssetUploadDialog.tsx`、
  `src/components/studio/assets/AssetDetailModal.tsx` + `AssetRegenerateSection.tsx`、
  `src/components/studio/assets/hooks/use-asset-library-parts.ts`、
  `src/server/api/routers/asset-procedures-regenerate.ts`（`asset.regeneratePlan`）、
  `src/server/api/routers/asset-procedures-create.ts`（`createFromUpload`）、
  `src/lib/workshop/asset-regenerate.ts` + `asset-regenerate-snapshot.ts`（纯计划与字段对照）

#### FR-AL-05 子目录树形管理

- 状态：已上线（#4943；#5915 收敛新建入口）
- 需求：资产库左侧是文件夹式目录树——八个固定分类作根（不可增删改名），
  分类下可自建多级子目录（如 角色 → 少女 → 活泼），用于按年龄 / 性格 / 外观 /
  风格等维度组织角色库、场景库；归属筛选只留 公共 / 项目 两档（无「全部」）。
- 行为与验收：① 点分类根 = 该分类全部资产（含未入目录的）；点子目录 =
  该目录及其全部后代目录的资产；② 目录行可新建子目录 / 重命名 / 删除，
  删除只对「空且无下级」的目录开放（有资产先移走）；新建入口收在节点行尾
  （hover / focus 露出，分类根同样有），当前选中的分类 / 目录底部另有一条
  有形入口供触屏与窄屏使用，**整棵树最多一条**（#5915：不再每个分类常驻
  一行相同的「新建子目录」）；③ 重命名目录时，
  目录内资产的 `subdir` 前缀由服务端整体改写，公共 / 项目两棵树互不影响，
  目标路径已有资产时拒绝；④ 资产卡可「移动」到其他目录（含移回分类根）；
  ⑤ 空目录刷新后仍在（本地声明），有资产的目录以数据库为准，不丢数据；
  ⑥ 目录名不能含 `/` 与控制字符、同层级不重名、路径总长 ≤120；
  ⑦ 新建目录按完整树路径（资产 subdir ∪ 隐式祖先 ∪ 已声明空目录）查重，命中自身或
  已存在的子路径均拒；父目录不存在时提示「上级目录不存在，请先创建上级目录」，不造
  悬空路径；
  ⑧ 项目档目录树与重命名按 `projectId` 隔离：项目 A 重命名目录不改项目 B 同名目录，
  目录树只返回所选项目的声明与计数。
- 落点：`src/lib/media/asset-folders.ts`（路径 / 建树纯派生，两侧共用）、
  `src/server/api/routers/asset.ts`（`asset.folderTree` / `renameFolder` / `updateSubdir`、
  `list` 的 `subdirPrefix` 过滤）、`src/lib/core/repository-asset.ts`（前缀匹配与改写）、
  `src/components/studio/assets/AssetFolderTree.tsx`（树视图）、
  `src/components/studio/assets/hooks/use-asset-folders.ts`（目录逻辑层）、
  `src/components/studio/assets/AssetFolderNameDialog.tsx` + `AssetFolderPickerDialog.tsx`（弹窗）

#### FR-AL-06 调研页成品入库

- 状态：已上线（#5114）
- 需求：脸库 / 风格库是找提示词与试画风的调研入口，真正要用的成品沉淀进资产库；
  两张结果卡都要有「加入资产库」动作，复用归属 / 分类 / 子目录弹窗与参数快照口径。
- 行为与验收：① 成品卡出现按钮，点击弹窗，可改归属 / 分类 / 子目录；
  ② 本地工作流通道带任务号，走 `asset.createFromTask`，提示词 / 负向词 / 参数快照由任务行提供；
  ③ 远端 API 通道没有任务行，带图片 URL + 提示词 / 模型走 `asset.createFromUrl`：
  服务端用统一 `safeFetch` 安全下载（SSRF 判据）、校验图片类型与大小、落进产物根后再复制进资产目录；
  ④ 同一张远端图 / 同一份上传重复点击按来源键幂等，只落一条资产一份文件；远端图片按限流读逐块累加、超限即取消上游流（#6063）；入库成功后资产列表缓存失效，两页立刻能看到新资产；失败有可读出口。
- 落点：`src/components/studio/faces/FaceLibrary.tsx`、`src/components/studio/styles/StyleLibrary.tsx`（按钮）、
  `src/components/studio/assets/AddToAssetLibraryDialog.tsx`（共用弹窗）、
  `src/components/studio/assets/hooks/use-asset-library.ts`（`addFromCandidate`）、
  `src/server/api/routers/asset.ts`（`createFromUrl`）、`src/lib/media/asset-store.ts`（远端缓冲落盘）。

#### FR-AL-07 参考素材库（姿势 / 服装 / 人像 + 三槽配方）

- 状态：已上线（#5331；#5812 补空态出口；#5930 补加载骨架与触控 / 长文本口径）
- 需求：参考素材库浏览本机 pose-gallery 导入的姿势 / 服装 / 人像三类素材，
  选入三槽后按 `referenceRecipe` 组装提示词并提交本机 ComfyUI。
- 行为与验收：① 三类可切换、可搜索、分页；② 空库区分「搜索无结果」与
  「本机没导入数据」，前者给「清空搜索」，后者给「刷新」「打开数据目录」并
  说明来源与目录口径（`asset` 表的 `pose-gallery/<kind>`）；③ 导入完成后点刷新
  重取列表；打开目录失败如实给出原因，不静默；④ 配方槽显示素材缩略图并可点开
  预览，配方区可「清空全部」「复制提示词」；⑤ 生成结果可下载、打开所在目录、
  用同配方再生成（#5813）；⑥ 载入中给与网格同形的骨架（`role="status"`，
  「正在加载参考素材」），素材名 / 槽内已选名被截断时悬停出全文，卡片槽位按钮与
  「清除」命中区 ≥24px，行内图标统一 16px（#5930）。
- 落点：`src/components/studio/reference-library/ReferenceLibrary.tsx`、
  `src/components/studio/reference-library/hooks/use-reference-library.ts`
