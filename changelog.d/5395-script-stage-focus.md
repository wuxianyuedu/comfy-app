## Changed

- 剧本阶段聚焦视图（ISSUE #5395）：参考 Arc Studio / Final Draft 的 Focus Mode，剧本阶段默认只保留顶栏、
  阶段轨道与中间剧本内容；`RunControlBar`（AI 自主成片横条）与 `WorkshopAside`（缺失素材 / 生成模型 /
  资源库）在该阶段隐藏，网格同步退掉 308px 空列。新增「显示完整视图 / 聚焦剧本」纯视觉开关，能力不丢失；
  其它五个阶段恒为全量、切回自动恢复。产品 FR-WP-12，需求数 145 → 146；补源码契约用例。\n\n
