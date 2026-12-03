## Fixed

- **历史卡片的状态不再只靠颜色表达**（#5698 / WCAG 2.1 SC 1.4.1）：此前卡片对「已完成 /
  失败 / 已取消」的可见区分**只有左缘那枚色条**，状态文字只存在于 `sr-only` 里 ——
  色觉障碍用户在失败以外很难分辨成功与取消，只靠颜色传达信息违反 WCAG 2.1 SC 1.4.1。
  现在每张卡首行都有一枚**可见**的状态文字（`data-slot="history-task-status"`）：
  左缘色条退为辅助线索，颜色继续作辅助但不再是唯一线索；文字档色取语义 token
  （`text-success-strong` / `text-danger-strong` / `text-ink-faint` / `text-primary-strong` /
  `text-info-strong`），明暗两态各自达标，且与左缘色条**同出** `history-utils` 的
  `STATUS_STYLE`（状态 → 语义色单点，不新增第二套状态色）。
  读屏文本不再重复：原先的 `sr-only` 状态名撤掉，由可见文字承担（既读得到也看得见）。
  回归判据在 `HistoryTaskCard.test.tsx`：断言**可见**状态文本（且不是 `sr-only`），
  「已完成 / 失败 / 已取消」三档各有自己的可见状态。
