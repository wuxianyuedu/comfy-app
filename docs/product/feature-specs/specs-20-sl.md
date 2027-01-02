# 20. 风格库（FR-SL）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.20 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-SL-01 侧栏风格库与可搜索画风列表

- 状态：已上线（#5069）
- 需求：侧栏「风格库」进入；画风提示词描述可搜索、可多选，结果并排对比。
- 行为与验收：① 侧栏有「风格库」入口且可点开（与资产库 / 角色库同族的全局视图）；
  ② 画风列表按名字 / 说明 / 标签模糊搜索，输入即时收窄；
  ③ 每条画风显示名字、说明与标签，可全选 / 清空，勾选数可见；
  ④ 已有画风来自 Skill 系统（119 条 `style` 分类种子：108 条日系动漫画风细分 + 3 条动漫阶段策略 +
  1 条作画术语与镜头语言 + 7 条原有风格模板），不在本页再抄一份数据；
  ⑤ 读取失败给「重试」出口（不写没有出口的「稍后重试」），载入中给与画风行同形的骨架，
  搜索无结果给「清空搜索」；画风名截断时悬停出全文，「全选 / 清空」命中区 ≥24px（#5932）。
- 落点：`src/components/studio/panels/NavItems.tsx`（入口）、
  `src/components/studio/shell/LazyViews.tsx` + `WorkspaceViewStack.tsx`（视图注册）、
  `src/components/studio/styles/StyleLibrary.tsx`（视图）、
  `src/server/api/routers/skill.ts`（`skill.list` 搜索）。

#### FR-SL-02 数据驱动的基础提示词拼接

- 状态：已上线（#5069）
- 需求：同一份基础提示词由用户输入 + 一个动漫角色形象 + 一个场景组成，可预览。
- 行为与验收：① 角色与场景是内置文字预设（各 8 条），按 id 选择，不选则不放进提示词；
  ② 拼接顺序固定为「用户输入 → 角色 → 场景」，空白项不进结果，页面显示拼好的预览；
  ③ 新增角色 / 场景只加一条预设数据，不改组件；用例钉住唯一 id 与拼接顺序。
- 落点：`src/components/studio/styles/style-presets.ts`（预设 + 纯拼接函数）、
  `style-presets.test.ts`（形状与拼接口径）。

#### FR-SL-03 多画风生图与画风扩展

- 状态：已上线（#5069 / #5098）
- 需求：对每个勾选画风用其提示词描述分别生图；只列支持文生图（T2I）的模型；
  用户能在界面新建画风，新增后立刻可选，不改代码；生成中的格子可单条取消。
- 行为与验收：① 模型候选经 `useModelCatalog("image", "T2I")` 收窄（本地工作流声明 T2I /
  远端模型配了 T2I 适配器），其他模式不出现；
  ② 本地走工作流封装 + `generate.generate` + SSE 观察取产物，远端走 `/api/workshop-api/generate`，
  两条链路都不新造；③ 画风模板含 `{subject}` 时替换主体，否则作为后缀，负向词去重；
  ④ 每格独立失败（一张失败不影响其他画风），有界并发 2；
  ⑤ 新建画风写 `skill.create`，保存后刷新列表并自动勾选，slug 重复给明确冲突提示；
  **标识不再由用户手填**：第一步只问用途（角色立绘 / 场景 / 特效）与风格方向，
  第二步填名字 / 说明 / 提示词 / 负向词 / 标签；标识由 `deriveStyleSlug(用途, 名字)`
  派生（正则校验仍在系统侧，中文名用确定性短哈希兜底）（#6107）；
  ⑥ 本地工作流通道在结果上记 taskId，单格「取消生成」打 `cancelTask` 后退订 SSE 并落到已取消；
  远端模型通道不产生任务行，按钮禁用并明确说明，不能假装取消成功。
- 落点：`src/components/studio/styles/hooks/use-style-library.ts`（编排，规范 17 ②）、
  `src/components/studio/hooks/use-library-selection.ts`（勾选态）、
  `src/components/studio/hooks/library-image-task.ts`（SSE 退订与取消落定）、
  `src/lib/workshop/generation-client.ts` + `generation-api-client.ts`（既有生成链路）、
  `src/lib/async-pool.ts`（有界并发）。
