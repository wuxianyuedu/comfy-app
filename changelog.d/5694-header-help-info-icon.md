## Changed

- **顶栏「说明」按钮换图标并放大一档（#5694）**：`HeaderHelp`（`TopBar` 视图标题右侧 /
  `PageHeader` 共用，全库唯一实现）的图标由细圈问号 `CircleHelp` 换成 `Info`（ⓘ）——
  这里给的是「这屏是什么」的说明，不是待答的问题；问号字形内部留白大，在 14px 档里
  只剩一个细圈、读不出意思，观感也偏小偏灰。同批把图标尺寸从 `size-3.5`（14px）
  抬到 `size-4`（16px，比标题的 `text-sm` 大一档）、色阶从 `text-ink-fainter` 提到
  `text-ink-faint`：读得出、仍不抢标题。按钮容器、`aria-label="说明"`、`Hint` 悬停文案
  与「没有说明不渲染」的宿主判据一律不变；两个宿主同形，暗亮两态都读得出。
  新增 `header-help.test.tsx` 钉住形态（info 字形、装饰性 aria-hidden、16px 档）。
