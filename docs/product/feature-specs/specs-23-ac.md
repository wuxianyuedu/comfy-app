# 23. 装饰库（FR-AC）

> [返回主篇](../feature-specs.md) · [编号总表](../feature-catalog.md) §2.23 · 每条四格：**状态 / 需求 / 行为与验收 / 落点**。

---

#### FR-AC-01 侧栏装饰库与可搜索的装饰列表

- 状态：已上线（#5126）
- 需求：侧栏「装饰库」进入；装饰提示词可搜索、可多选（全选 / 清空）后批量入队。
- 行为与验收：① 侧栏有「装饰库」入口且可点开（默认切走保留）；② 列表按名字 / 说明 /
  提示词 / 标签模糊搜索，空词回全部；③ 每条显示名字、中文说明与标签；④ 数据来自内置预设数组。
- 落点：`src/components/studio/accessories/AccessoryLibrary.tsx` 与侧栏注册链（同 #5125）。

#### FR-AC-02 数据驱动装饰提示词拼接

- 状态：已上线（#5126）
- 需求：每条装饰有一条完整正向提示词，可直接复制。
- 行为与验收：① 内置 108 条装饰预设（头饰发饰 / 面饰耳饰 / 颈饰胸饰 / 手饰臂饰 / 腰饰挂件 /
  道具特殊，每类 18 条），按分类拆成 6 个静态数据文件汇总；② 正向 = 半身特写前缀 + 预设词 +
  立绘唯一「无文字」正向约束；负向复用立绘唯一口径；③ 预设 id 跨文件唯一、字段非空。
- 落点：`src/components/studio/accessories/accessory-presets.ts` 与 `accessory-presets-*.ts`。

#### FR-AC-03 一键复制、批量生图与入库

- 状态：已上线（#5126）
- 需求：与服饰库完全同构的复制 / 批量生图 / 单条取消 / 成品入库。
- 行为与验收：与 FR-CO-03 逐条一致；两页共用 `useResearchLibrary` + `ResearchLibraryView`
  - `ResearchResultCard`，不新造第二套（规范 12 §12.12 / 硬规则 20）。
- 落点：`src/components/studio/accessories/AccessoryLibrary.tsx`、`src/components/studio/research/**`。
