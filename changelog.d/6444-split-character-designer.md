## Changed

- **拆文件第七刀：`workshop/CharacterDesigner.tsx` 743 → 三份**。
  - `CharacterDesignerParts.tsx`（182 行）：三件纯展示件（LoRA 绑定块 / 角色列表行 /
    字段壳）+ 属性字符串小工具（`splitAttr` / `joinAttr` / `attrSet`）。
  - `CharacterCardEditor.tsx`（237 行）：角色卡编辑面板（纯展示 + 回调）。
  - `CharacterDesigner.tsx`（381 行）：只剩编排（选中态、生成 / 提取流程、增删动作）。

## Fixed

- `function-component-definition` **5 处归零**：五件组件一律转箭头函数（新文件不享有
  逐字路径豁免，不转就红）。
- `no-shadow` 1 处：`styles.find((style) => …)` 的回调参数改 `candidate`。
- `no-unnecessary-condition` 3 处：列表摘要的 `part?.trim() ?? ""` 改成「先滤空项再 trim」
  （缺失项跳过是既有语义）；卡编辑的 `styleTags ?? []` 是对旧项目数据的兜底，保留守卫 +
  行内理由。
- `max-lines` 1 条随拆分消失。
- `brand-soft-surface-uses.cjs` 的 `MARK_FILES` 登记跟着代码改路径
  （`CharacterDesigner.tsx` → `CharacterCardEditor.tsx`，「AI 润色按钮的选中态底」）。
- 两份新文件在 `filename-case-p2` 各登记 1 处（与 `CharacterDesigner.tsx` 同一条裁决：
  R1 要 PascalCase、`filename-case` 要 kebab）。
