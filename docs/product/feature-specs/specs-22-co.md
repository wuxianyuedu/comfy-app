# 22. 服饰库（FR-CO）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.22 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-CO-01 侧栏服饰库与可搜索的服饰列表

- 状态：已上线（#5125）
- 需求：侧栏「服饰库」进入；服饰提示词可搜索、可多选（全选 / 清空）后批量入队。
- 行为与验收：① 侧栏有「服饰库」入口且可点开（与脸库同族的全局视图，默认切走保留）；
  ② 列表按名字 / 说明 / 提示词 / 标签模糊搜索，空词回全部；③ 每条显示名字、中文说明与标签；
  ④ 数据来自内置预设数组，不在本页再抄一份服饰词表；⑤ 默认选中第一条；
  ⑥ 侧栏按六个内置分类（中式 / 日韩 / 西式 / 现代 / 职业 / 奇幻）筛选，「全部」回看全量、
  「全选」只选当前分类（#5934）；预设 tags[0] 的细类（日式 / 韩式 / 科幻）先归一到这六类，
  避免产生分类之外的孤儿档。
- 落点：`src/components/studio/panels/NavItems.tsx`、`LazyViews.tsx`、`WorkspaceViewStack.tsx`、
  `src/components/studio/costumes/CostumeLibrary.tsx`（视图与配置）。

#### FR-CO-02 数据驱动服饰提示词拼接

- 状态：已上线（#5125）
- 需求：每条服饰有一条完整正向提示词，可直接复制。
- 行为与验收：① 内置 108 条服饰预设（中式 / 日韩 / 西式历史 / 现代休闲 / 职业功能 / 奇幻科幻，
  每类 18 条），按分类拆成 6 个静态数据文件汇总，避免单文件超 900 行；
  ② 正向 = 全身立绘前缀 + 预设词 + 立绘唯一「无文字」正向约束；负向复用立绘唯一口径；
  ③ 预设 id 跨文件唯一、字段非空；用例钉住形状、数量与拼接口径。
- 落点：`src/components/studio/costumes/costume-presets.ts` 与 `costume-presets-*.ts`、
  `src/components/studio/research/research-prompt.ts`（正负词与搜索的唯一口径）。

#### FR-CO-03 一键复制、批量生图与入库

- 状态：已上线（#5125）
- 需求：复制走平台唯一出口；选支持 T2I 的模型批量生图，逐条可取消；成品可加入资产库。
- 行为与验收：① 模型候选经 `useModelCatalog("image","T2I")` 收窄；本地通道走既有工作流 +
  SSE 观察，远端通道走 `apiGenerateImage`，有界并发 2；② 本地通道逐条结果留 taskId，
  「取消生成」打 `cancelTask` 后退订 SSE、落已取消；远端无任务行，按钮禁用并说明；
  ③ 结果卡「加入资产库」复用 `AddToAssetLibraryDialog`：本地带 taskId 走 `asset.createFromTask`，
  远端带 URL + 提示词走 `asset.createFromUrl`；④ 失败有逐条可读出口。
- 落点：`src/components/studio/research/hooks/use-research-library.ts`（四页共用编排）、
  `ResearchLibraryView.tsx`（共用视图）、`assets/ResearchResultCard.tsx`（共用结果卡）。
