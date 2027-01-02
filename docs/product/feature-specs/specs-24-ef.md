# 24. 特效库（FR-EF）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.24 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

> CG / 游戏 / 2D 特效的检索与关键帧生产层（#5826）。首期只做 2D 特效：
> 从预设到提示词、批量生成、挑图、入库形成闭环；序列帧与合成层后续在同一条链路上扩展。

---

#### FR-EF-01 侧栏特效库与 2D 分类

- 状态：已上线（#5826 / #5842）
- 需求：侧栏「特效库」进入；144 条结构化 2D 特效预设按 12 个门类筛选，可搜索、可多选。
- 行为与验收：① 侧栏有「特效库」入口且可点开（默认切走保留）；② 分类标签含
  「全部 + 元素 / 能量 / 战斗打击 / 天气环境 / 粒子抽象 / 转场与 UI / 风格化 /
  后处理 / 魔法自然 / 游戏反馈 / CG 合成 / UI 与符号」，每类 12 条；
  ③ 每条显示名称、中文说明、标签与「阶段 · 运动 · 粒子 · 时长 · 循环 · 配色」；
  ④ 关键词可命中结构化元数据；⑤ 全选只作用于当前分类筛选结果。
- 落点：`src/components/studio/effects/EffectsLibrary.tsx`、
  `src/components/studio/effects/effect-presets.ts`、`effect-preset-model.ts` 与 12 个分类文件。

#### FR-EF-02 2D 特效完整生产流程

- 状态：已上线（#5826 / #5849）
- 需求：从选特效到成品入库的闭环，而不是只给一份静态提示词表。
- 行为与验收：① 五步流程条：选特效 → 定方向 → 生成序列帧 → 对比挑图 → 沉淀资产；
  ② 支持补充镜头 / 材质 / 节奏 / 配色，并进入最终提示词；③ 可复制完整提示词；
  ④ 序列帧支持 4 / 8 / 16 / 24 帧、4 / 6 / 8 列、8 / 12 / 16 / 24 FPS 与循环，
  非法帧列组合自动回退 4 列；⑤ 选支持 T2I 的模型批量生成精灵图，本地通道逐条取消，
  远端通道禁用并说明；⑥ 结果卡显示网格、帧信息并支持下载精灵图；
  ⑦ 支持导出 PNG 序列 ZIP 与 JSON 元数据，ZIP 内包含逐帧 PNG 和帧名 / 时长 / FPS / 循环信息；
  ⑧ 结果卡支持按 FPS 播放 / 暂停、上一帧 / 下一帧与帧计数，播放时隐藏网格，暂停时恢复。
- 落点：`src/components/studio/research/ResearchLibraryView.tsx`、
  `src/components/studio/research/hooks/use-research-library.ts`、
  `src/components/studio/effects/effect-sequence.ts`、`SpriteSheetPreview.tsx`。

#### FR-EF-03 成品入库「特效」分类

- 状态：已上线（#5826）
- 需求：特效生成结果一键加入资产库，分类默认「特效」，与既有资产同一条入库链路。
- 行为与验收：① 资产库分类新增「特效」（八分类）；② 本地通道走任务快照，
  远端通道保留提示词 / 模型 / 负向词等元数据；③ 归属 / 子目录弹窗复用现有实现。
- 落点：`src/components/studio/assets/asset-categories.ts`、
  `src/components/studio/assets/ResearchResultCard.tsx`。

#### FR-EF-04 通用调研视图的可选扩展位

- 状态：已上线
- 需求：脸库 / 风格库 / 服饰库 / 装饰库 / 特效库共用一份调研视图；个别页按需要
  打开分类栏、补充提示词输入与制作流程说明，其余页的既有行为不变。
- 行为与验收：① `ResearchLibraryView` 的可选配置位 `groups`（分类栏）、
  `allowPromptNote`（补充提示词）、`processSteps`（制作流程说明）缺省不渲染；
  ② 分类栏由 `groups` 决定，未配置即不显示（脸库 / 风格库 / 装饰库不显示，
  服饰库 / 特效库显示）；③ 补充提示词只在 `allowPromptNote` 为真时出现（特效库）；
  ④ 制作流程说明只在配了 `processSteps` 时渲染（特效库），空态展开成五格卡、
  有内容时收成一行；
  ⑤ 既有服饰 / 装饰 / 脸 / 风格库的行为与文案不因这些扩展位改变。
- 落点：`src/components/studio/research/ResearchLibraryView.tsx`、
  `src/components/studio/effects/EffectsLibrary.tsx`（三件都开）、
  `src/components/studio/costumes/CostumeLibrary.tsx`（只开 `groups`）
