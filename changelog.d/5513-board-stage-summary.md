## Added

- 镜头级生产看板数据层（ISSUE #5513 / #5486 G-BOARD）：`boardStageCounts` 按 8 档状态汇总镜头数（缺档为 0，脏状态归首列）；`boardFilterShots` 按状态 / 负责人 / 阻塞 / 返修筛选看板镜头。Kanban / 甘特视图与批量操作留后续切片，只读数据走既有 controller。
