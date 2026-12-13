## Fixed

- **测试模型左栏「来源 / 用途」两枚多选筛选下拉放到同一行**（ISSUE #6566）：#6534 加的筛选条容器是
  `flex flex-wrap`，窄侧栏里两枚触发器放不下 → 折成两行竖排。改为不折行、两枚各 `flex-1 min-w-0`
  平分一行（标签超长由触发器内 truncate 兜底）。顺带把这块筛选（状态 hook + 一行筛选条）从
  `ModelTestTree.tsx` 拆到 `ModelTestFacets.tsx`（文件长度棘轮 + 单一职责），ModelTestTree 只管树与交互。
