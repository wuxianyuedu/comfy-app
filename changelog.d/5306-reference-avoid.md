## Added

- 参考图职责负向边界（ISSUE #5306，借鉴 liblibTv 工艺手册 1.4 素材职责行）：每个职责（identity/texture/background/wardrobe/prop）有默认禁带项，`referenceRoleAnnotation` 可选逐素材追加「不采用…」；逐镜生图默认开启，明示每张图不采用的部分防素材污染，提示词只在调用点需要时膨胀。补 2 条纯函数用例，产品阶段④口径同步更新。
