## Fixed

- **历史页时间排序与服务端分页口径统一**（#5701）：`task.list` 新增 `order`
  （`newest` / `oldest`），历史页把它下推服务端；排序列改为最近活动时刻
  `COALESCE(finishedAt, claimedAt, createdAt)`，分页 cursor（skip）与 ORDER BY
  在同一顺序上推进。前端不再对已加载行二次排序 —— 跨页加载不会把旧任务突然
  插到前面、日期分组与滚动锚点保持稳定。队列页不传 `order`，仍是
  `sortOrder / createdAt` 的领取侧口径。
- 回归：跨页「旧提交、新完成」任务在 newest / oldest 下均保持全局顺序，
  两页不重不漏；不传 order 时队列默认序不变。
