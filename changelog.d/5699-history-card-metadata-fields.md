## Fixed

- **历史页的卡片真的带上参考图 / 尺寸 / 时长三列**（#5699）：服务端 `task.list` 一直在下发
  `referenceImages` / `sizeText` / `durationText`，卡片组件也一直在渲染这三列 —— 但中间的
  搬运层（`useStableHistoryTasks` 的**手工字段白名单**）没搬它们，于是真实历史页上这三列
  **整列不出现**；而「直传 props」的纯组件测试一直是绿的，测不到这层接线。
  现在白名单补上三列，`sameTaskRow` 也把这三列纳入判等（参考图是数组 ⇒ 按内容判等；
  尺寸 / 时长是短标签 ⇒ 按字符串判等）：三列内容不变时仍复用旧数组引用（不因这三列把
  每张卡都打掉），内容变了才重建。
  回归判据新增 `src/components/studio/history/hooks/use-stable-history-tasks.card.test.tsx`：
  **hook → 卡片**的真接线用例（三列到卡片上看得见；从有值变为空值时卡片同步消失；三列
  内容不变时仍复用旧引用）—— 专治「只测纯组件、测不到接线」那一类洞。
