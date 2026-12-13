## Added

- **列表卡片上的特效产物只显示第 0 帧（#6623）**：精灵图（`columns × rows` 网格）铺在几十像素的
  卡片里，既看不出那是「一帧画面」也看不出是序列 —— 现在只把**左上那一格**留在画面内。承 #6619
  （PR #6622）的落库口径：`params.sprite = { columns, fps, frames, loop }` 已随任务与资产继承，
  详情能播 / 逐帧，卡片此前一直读不到。
- **裁切算术收成唯一一处（`spriteFrameClip`）**：详情逐帧那段内联百分比
  （`translate(-x%, -y%)` + `columns×100% / rows×100%`）此前只有它自己用；本次提到
  `src/lib/media/sprite-sheet-params.ts` 的纯函数层，详情的 `SpriteSequenceView` 与卡片共用同一出口
  —— 分两处写的话，将来换帧口径必然只改一半。外壳件 `SpriteFrameClipBox`
  （`src/components/studio/effects/`）同理只一份：历史卡与资产卡各自一条投影、行为必须一致。
- **数据面各补一小口，不放大载荷**：历史卡走 `TaskItem.params`（列表早就带着了）；资产卡由
  `asset.list` 投影**只**下发派生的 `spriteFrame: { columns, frames } | null` —— 一条 200 项的页
  不必把整份生成参数背进列表。`spriteRows` 的入参相应收到 `columns` / `frames` 两枚（行数只有
  这一个算法出处）。
- **读不出就不裁**：沿用 `readSpriteSheetParams` 的判据（缺键 / 形状不对 / `frames` 除不尽
  `columns` ⇒ `null`），与详情同一口径 —— 宁可按普通图片显示，也不拿错帧数去切一张正常图。
- 用例：`spriteFrameClip` 三形（第 0 帧零位移、跨行取帧 x 取模 y 整除、1×1 等价原图）+
  `spriteRows` 收窄后的形状 + 历史卡一组（有序列 ⇒ 外壳 400%/200% 且停在第 0 格；旧任务 ⇒ 不裁；
  形状不对 ⇒ 不裁）+ 资产卡一组（同上两形）+ `asset.list` 投影一组（有序列给
  `{columns: 4, frames: 8}`、无序列 `null`）。
