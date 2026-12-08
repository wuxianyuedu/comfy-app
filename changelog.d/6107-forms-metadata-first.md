## Changed

- **三处表单改成「先问元信息、再要成品字段」**（ISSUE #6107，规范 03 §3.16.2 第 6 条）：

  - 新建角色（`CharacterEditDialog`）拆两步：第一步只问用途（主角 / 配角 / 场景用）与
    风格方向，第二步才是名字 / 原型 / 性别 / 详细描述；原型按用途预填、描述示例按方向变。
    编辑角色没有第一步（已有档案直接给全字段）。
  - 新建画风（`StyleLibrary` 的 `NewStyleForm`）拆两步：第一步只问用途（角色立绘 / 场景 /
    特效）与风格方向，第二步填名字 / 说明 / 提示词 / 负向词 / 标签。**画风标识不再手填**：
    由 `deriveStyleSlug(用途, 名字)` 派生（`style-draft.ts`，正则校验仍在系统侧，
    中文名用确定性短哈希兜底）。
  - 反馈弹窗（`FeedbackDialog`）拆两步：第一步只问「界面 / 类型 / 严重度 / 复现性」
    （不选界面不能进第二步），第二步才是描述 / 截图 / 诊断包；元信息随草稿进 Issue 正文的
    「## 问题定位」段（`FeedbackDraft.meta`，可缺省，带了就四字段齐全才收）。

  - 行为测试：`CharacterEditDialog.test.tsx`、`FeedbackDialog.test.tsx`、
    `StyleLibrary.test.tsx`（两步形态 + 不再出现标识输入）、`style-draft.test.ts`、
    `use-style-library.test.ts`（标识由用途与名字派生）、`feedback-contract.test.ts`
    （元信息校验与正文段落）。
  - 同步产品验收口径 `docs/product/feature-specs.md`（FR-CL-01 / FR-SL-03 / FR-MC-05）。
