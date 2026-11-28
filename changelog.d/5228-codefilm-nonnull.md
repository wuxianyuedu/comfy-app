## Fixed

- codefilm 静态 QA 的非空断言（#5228）：`qa-rules.ts` 有 6 处下标访问 `!`，命中 AST 聚合的
  non-null 硬闸（§18 类型安全），GA `heavy-gates` 判红拦住合并。改为 `for...of` + 显式
  `prev !== undefined` 守卫，与判据同一处落地；本地重档 63 条红 0。
