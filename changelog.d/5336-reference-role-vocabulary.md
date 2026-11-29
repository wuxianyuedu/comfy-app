## Fixed

- 参考图职责两套词表并存（ISSUE #5336）：`src/lib/workshop/reference-roles.ts` 的五职责与
  `assets/reference-recipe.ts` 的四槽位此前互不相认。以 lib 为唯一真值源，新增显式映射
  （portrait→identity / costume→wardrobe / pose→identity / extra→prop），配方提示词的「不采用什么」
  改走同一份 `roleAvoidOf`；旧 `ReferenceRole` 保留为类型别名，不另造第三套词表。补映射与禁带项用例。\n
