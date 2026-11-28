## Added

- 资产库接入结构化参考素材配方（ISSUE #5311）：`asset.params.referenceRecipe` 可登记人像 / 服装 / 姿势 /
  附加参考位，每槽写明 `take`（只取什么）与 Depth 标记；新增纯派生 `reference-recipe.ts` 组装提示词，
  资产详情面板显示配方并支持「复制参考提示词」。不动 DB schema、不新增 tRPC procedure。
- 通用制作 playbook 补上 `referenceRecipe` 的录入形状与复制出口，新项目照抄即可。\n
