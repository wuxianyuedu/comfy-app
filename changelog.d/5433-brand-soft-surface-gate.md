## Added

- **「结构性表面误用品牌浅底」有了机器判据**（ISSUE #5433 / #5405 漏网根因）：`scripts/gates/brand-soft-surface-uses.cjs`（`pnpm theme:brand-soft`，pre-commit 的 D 组、硬闸、带 `--staged`）判两件事 —— ① `bg-primary-soft/<数字>` 这类**调淡**的品牌浅底在任何文件里都不许出现（调 alpha 的唯一语义就是「要在它下面压一层别的底」，也就是把它当"面"用）；② 顶格的 `bg-primary-soft` / `bg-accent-soft` 只许出现在登记过的记号文件（`MARK_FILES`）里。此前只有「表面 token 的**值**是否染回蓝紫」那一层判据（`tests/surface-neutrality.test.ts`），`#5405` 那一轮它全绿而工坊 AI 操作卡的整块底仍是品牌紫 —— 判据绿推不出用法对。
- **口径写进规范**：`docs/standards/03-样式与-tailwind.md` §3.6.5 给出「记号 vs 面」的分档表、两条判据、不在面上的近邻（`text-primary-soft` 是深底上的浅字、`border-primary-soft` 随 box 走），以及为什么静态判据看不见盒子大小、把「是不是面」留给登记与 review。

## Fixed

- **工坊「用一句话生成角色」卡改中性**（ISSUE #5433）：`CharacterDesigner` 的独立区块此前用 `border-primary-soft bg-primary-soft/30`，与 #5426 修掉的那两张 AI 操作卡同形 —— 整块底是品牌紫。改成 `border-border bg-surface`，与角色卡列表同一套表面。
- **三处调淡的品牌浅底改品牌原色 + alpha**：`StoryboardPlanner` 的 AI 进度条与 `AppearanceSection` 的字体拖放区（`bg-primary-soft/40` → `bg-primary/10`）、`ContractInputCatalog` 的新建输入行（`bg-primary-soft/20` → `bg-primary/8`）。视觉上是同一档轻量品牌底，但不再借用「浅底」那颗 token 当"面"。
- **参考图挂载编辑横条**（`WorkflowEditorCanvasOverlays`）：`border-primary-soft bg-primary-soft/30` → `border-primary/30 bg-primary/10`，与同族的 IO 编辑横条一致。
