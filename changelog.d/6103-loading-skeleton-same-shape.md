## Fixed

- 7 处加载态改成与真实内容同形的 `Skeleton`，加载完成不重排、加载期不出空态/成品态文案：
  项目列表 `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4` 卡片网格骨架；
  素材面板按 `display` grid/list + `gridColsClass` 分两支；
  历史 `estimateHistoryRowHeight(hoverReveal)` 151/242px 骨架高；
  产出封面 `loading` 档不打印「生成结果将作为封面展示在这里」；
  控制台 4~6 行等宽横条而非居中 `Spinner`/`EmptyState`；
  设置 `SettingsLoadingSkeleton` 12 分区「标题条 + 卡片行」而非整屏 `PageLoading`；
  队列 `c.loading` 时「跑动中 / 排队中 / 最近结果」骨架行，不提前出「没有排队中的条目」等空态。
- 口径：`docs/standards/03` §3.16.2 第 8 条补「骨架的行列 / 尺寸档必须来自同屏真实内容的同一处定义」；`.qoder/skills/design-review/SKILL.md` 检查清单同步。
